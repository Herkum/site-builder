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

# Every request to the editor: the app's own paths. With a domain
# (dns.tf): www. and the CloudFront address answer 301 to the domain (the
# browser keeps the #/... part, so old links and emailed ones still work).
# Serve the app for both sign-in paths and the previous admin bookmark.
resource "aws_cloudfront_function" "app_paths" {
  name    = "${var.project_name}-app-paths"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    var DOMAIN = "${var.app_domain}";
    function handler(event) {
      var request = event.request;
      var host = request.headers.host ? request.headers.host.value : "";
      if (DOMAIN && host !== DOMAIN) {
        var query = [];
        for (var key in request.querystring) {
          var item = request.querystring[key];
          var values = item.multiValue ? item.multiValue : [item];
          for (var i = 0; i < values.length; i++) {
            query.push(encodeURIComponent(key) + (values[i].value === "" ? "" : "=" + encodeURIComponent(values[i].value)));
          }
        }
        var location = "https://" + DOMAIN + request.uri + (query.length ? "?" + query.join("&") : "");
        return { statusCode: 301, statusDescription: "Moved Permanently", headers: { location: { value: location } } };
      }
      if (["/login", "/login/", "/admin", "/admin/", "/admin/login", "/admin/login/"].indexOf(request.uri) !== -1) {
        request.uri = "/index.html";
      }
      return request;
    }
  JS
}

resource "aws_cloudfront_distribution" "app" {
  enabled             = true
  comment             = "${var.project_name} editor"
  default_root_object = "index.html"
  aliases             = local.app_names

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

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.app_paths.arn
    }
  }

  # The editor uses hash routing (#/sites/...), so there is no SPA fallback
  # to index.html: every real path is a real file, except the sign-in routes
  # (app_paths, above).

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = local.custom_domain ? null : true
    acm_certificate_arn            = local.custom_domain ? aws_acm_certificate_validation.app[0].certificate_arn : null
    ssl_support_method             = local.custom_domain ? "sni-only" : null
    minimum_protocol_version       = local.custom_domain ? "TLSv1.2_2021" : null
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
  # dist's config.js is the local-dev copy; the deployed one comes from
  # config.js.tpl and must never be clobbered.
  app_files = [for f in fileset(local.dist_dir, "**/*") : f if f != "config.js"]
}

resource "aws_s3_object" "app_files" {
  for_each     = toset(local.app_files)
  bucket       = aws_s3_bucket.app.id
  key          = each.value
  source       = "${local.dist_dir}/${each.value}"
  etag         = filemd5("${local.dist_dir}/${each.value}")
  content_type = lookup(local.content_types, try(regex("\\.[^.]+$", each.value), ""), "application/octet-stream")
  # assets/ are fingerprinted (cache forever); everything else revalidates so
  # browsers get the new bundle.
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
    sites_domain   = var.sites_domain
    # The sign-in page's "Continue with" buttons: provider -> client ID.
    sign_in_providers = jsonencode(local.signin_client_ids)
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
    command = "aws cloudfront create-invalidation --distribution-id ${aws_cloudfront_distribution.app.id} --paths '/index.html' '/config.js' '/' '/login' '/login/' '/admin' '/admin/' '/admin/login' '/admin/login/' --profile ${var.aws_profile}"
  }

  depends_on = [aws_s3_object.app_files, aws_s3_object.app_config]
}

output "app_url" {
  value = local.app_origin
}
