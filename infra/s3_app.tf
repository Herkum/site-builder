# The editor (React SPA). Kept on its own distribution, apart from published
# sites - see s3_sites.tf for why.

resource "aws_s3_bucket" "app" {
  bucket = "${var.project_name}-app-${local.account_id}"
}

resource "aws_s3_bucket_public_access_block" "app" {
  bucket                  = aws_s3_bucket.app.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_cloudfront_origin_access_control" "app" {
  name                              = "${var.project_name}-app-oac"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_distribution" "app" {
  enabled             = true
  comment             = "${var.project_name} editor"
  default_root_object = "index.html"

  origin {
    domain_name              = aws_s3_bucket.app.bucket_regional_domain_name
    origin_id                = "s3-app"
    origin_access_control_id = aws_cloudfront_origin_access_control.app.id
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3-app"
    viewer_protocol_policy = "redirect-to-https"
    compress               = true
    min_ttl                = 0

    forwarded_values {
      query_string = false
      cookies {
        forward = "none"
      }
    }
  }

  # The editor uses hash routing (#/sites/...), so there is no SPA fallback
  # to index.html here - every real path is a real file.

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

resource "aws_s3_bucket_policy" "app" {
  bucket = aws_s3_bucket.app.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "AllowCloudFrontOAC"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.app.arn}/*"
      Condition = {
        StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.app.arn }
      }
    }]
  })
}

locals {
  # `npm run build` output. Run it before `terraform plan`.
  dist_dir = "${path.module}/../frontend/dist"
  content_types = {
    ".html"  = "text/html"
    ".js"    = "application/javascript"
    ".css"   = "text/css"
    ".svg"   = "image/svg+xml"
    ".png"   = "image/png"
    ".ico"   = "image/x-icon"
    ".json"  = "application/json"
    ".woff2" = "font/woff2"
  }
  # config.js in dist is the local-dev copy from frontend/public/ (it's
  # gitignored) - the deployed one is rendered from config.js.tpl below and
  # must never be clobbered by it.
  app_files = [for f in fileset(local.dist_dir, "**/*") : f if f != "config.js"]
}

resource "aws_s3_object" "app_files" {
  for_each     = toset(local.app_files)
  bucket       = aws_s3_bucket.app.id
  key          = each.value
  source       = "${local.dist_dir}/${each.value}"
  etag         = filemd5("${local.dist_dir}/${each.value}")
  content_type = lookup(local.content_types, try(regex("\\.[^.]+$", each.value), ""), "application/octet-stream")
  # Vite fingerprints everything under assets/, so those can be cached
  # forever; anything else (index.html) must revalidate on every load or
  # browsers keep pointing at the previous build's bundle.
  cache_control = startswith(each.value, "assets/") ? "public, max-age=31536000, immutable" : "no-cache"
}

resource "aws_s3_object" "app_config" {
  bucket = aws_s3_bucket.app.id
  key    = "config.js"
  content = templatefile("${path.module}/../frontend/config.js.tpl", {
    cognito_domain = "https://${aws_cognito_user_pool_domain.users.domain}.auth.${var.aws_region}.amazoncognito.com"
    client_id      = aws_cognito_user_pool_client.editor.id
    api_base       = trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/")
    redirect_uri   = "${local.app_origin}/"
    logout_uri     = "${local.app_origin}/"
    sites_origin   = local.sites_origin
  })
  content_type  = "application/javascript"
  cache_control = "no-cache"

  lifecycle {
    precondition {
      condition     = fileexists("${local.dist_dir}/index.html")
      error_message = "frontend/dist is missing - run `npm run build` in frontend/ before terraform plan."
    }
  }
}

resource "null_resource" "invalidate_app_cache" {
  triggers = {
    files_hash  = sha1(join(",", [for f in local.app_files : filemd5("${local.dist_dir}/${f}")]))
    config_hash = sha1(aws_s3_object.app_config.content)
  }

  provisioner "local-exec" {
    command = "aws cloudfront create-invalidation --distribution-id ${aws_cloudfront_distribution.app.id} --paths '/index.html' '/config.js' '/' --profile ${var.aws_profile}"
  }

  depends_on = [aws_s3_object.app_files, aws_s3_object.app_config]
}

output "app_url" {
  value = local.app_origin
}
