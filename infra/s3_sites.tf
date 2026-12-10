# Published sites and user uploads, on a separate distribution (a separate
# origin) from the editor. That separation is a security boundary, not
# tidiness: every published page is user-authored, and the editor keeps its
# Cognito token in sessionStorage, which any page on the same origin could
# read. Never serve published content from the app distribution.
#
# Layout:
#   _assets/site.css, _assets/404.html   platform files (below)
#   uploads/<owner sub>/<uuid>.<ext>     images, via the uploads Lambda
#   <slug>/index.html                    a site's home page
#   <slug>/<page path>/index.html        its other pages

resource "aws_s3_bucket" "sites" {
  bucket = "${var.project_name}-sites-${local.account_id}"
}

resource "aws_s3_bucket_public_access_block" "sites" {
  bucket                  = aws_s3_bucket.sites.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Browsers upload images straight to S3 with a presigned POST.
resource "aws_s3_bucket_cors_configuration" "sites" {
  bucket = aws_s3_bucket.sites.id

  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = [local.app_origin, local.local_dev_origin]
    allowed_headers = ["*"]
    max_age_seconds = 3000
  }
}

resource "aws_cloudfront_origin_access_control" "sites" {
  name                              = "${var.project_name}-sites-oac"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# S3 behind OAC has no directory indexes, so /<slug>/about/ is rewritten to
# /<slug>/about/index.html here, and /<slug>/about redirects to the slash
# form so relative URLs in pages resolve against the right folder.
resource "aws_cloudfront_function" "sites_index" {
  name    = "${var.project_name}-sites-index"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    function handler(event) {
      var request = event.request;
      var uri = request.uri;
      if (uri.endsWith("/")) {
        request.uri = uri + "index.html";
        return request;
      }
      if (uri.split("/").pop().indexOf(".") === -1) {
        return {
          statusCode: 301,
          statusDescription: "Moved Permanently",
          headers: { location: { value: uri + "/" } },
        };
      }
      return request;
    }
  JS
}

resource "aws_cloudfront_distribution" "sites" {
  enabled = true
  comment = "${var.project_name} published sites"

  origin {
    domain_name              = aws_s3_bucket.sites.bucket_regional_domain_name
    origin_id                = "s3-sites"
    origin_access_control_id = aws_cloudfront_origin_access_control.sites.id
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3-sites"
    viewer_protocol_policy = "redirect-to-https"
    compress               = true
    # min_ttl 0 lets the publish Lambda's `Cache-Control: no-cache` take
    # effect, so a republish shows up without a CloudFront invalidation.
    min_ttl     = 0
    default_ttl = 3600
    max_ttl     = 86400

    forwarded_values {
      query_string = false
      cookies {
        forward = "none"
      }
    }

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.sites_index.arn
    }
  }

  # A missing key comes back from S3 as 403 under OAC (no ListBucket).
  custom_error_response {
    error_code         = 403
    response_code      = 404
    response_page_path = "/_assets/404.html"
  }

  custom_error_response {
    error_code         = 404
    response_code      = 404
    response_page_path = "/_assets/404.html"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

resource "aws_s3_bucket_policy" "sites" {
  bucket = aws_s3_bucket.sites.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "AllowCloudFrontOAC"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.sites.arn}/*"
      Condition = {
        StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.sites.arn }
      }
    }]
  })
}

resource "aws_s3_object" "site_css" {
  bucket        = aws_s3_bucket.sites.id
  key           = "_assets/site.css"
  source        = "${path.module}/../shared/site.css"
  etag          = filemd5("${path.module}/../shared/site.css")
  content_type  = "text/css"
  cache_control = "no-cache"
}

resource "aws_s3_object" "not_found" {
  bucket        = aws_s3_bucket.sites.id
  key           = "_assets/404.html"
  source        = "${path.module}/../shared/404.html"
  etag          = filemd5("${path.module}/../shared/404.html")
  content_type  = "text/html"
  cache_control = "no-cache"
}

output "sites_url" {
  value = local.sites_origin
}
