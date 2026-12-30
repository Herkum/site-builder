# Published sites and uploads, on a separate distribution from the editor: a
# security boundary, since published pages are user-authored and the editor's
# token sits in localStorage. Never serve them from the app distribution.
#
# Layout: _assets/site.css and _assets/404.html, uploads/<owner
# sub>/<uuid>.<ext>, <slug>/index.html, <slug>/<page path>/index.html.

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

# S3 behind OAC has no directory indexes: /x/ is rewritten to /x/index.html,
# and /x redirects to /x/ so relative URLs resolve. With sites_domain set
# (sites_dns.tf), <slug>.<domain>/x is the bucket's <slug>/x (shared
# _assets/ and uploads/ as they are; a link already starting /<slug>/
# too), and the CloudFront address's /<slug>/x moves there for good.
resource "aws_cloudfront_function" "sites_index" {
  name    = "${var.project_name}-sites-index"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    var DOMAIN = "${var.sites_domain}";
    var SHARED = ["_assets", "uploads"];
    function moved(location) {
      return { statusCode: 301, statusDescription: "Moved Permanently", headers: { location: { value: location } } };
    }
    function handler(event) {
      var request = event.request;
      var uri = request.uri;
      var host = request.headers.host ? request.headers.host.value.toLowerCase() : "";
      var first = uri.split("/")[1] || "";
      var club = DOMAIN && host.endsWith("." + DOMAIN) ? host.slice(0, -DOMAIN.length - 1) : "";
      if (DOMAIN && !club && first && SHARED.indexOf(first) === -1 && /^[a-z0-9-]+$/.test(first)) {
        return moved("https://" + first + "." + DOMAIN + (uri.slice(first.length + 1) || "/"));
      }
      if (uri.split("/").pop().indexOf(".") === -1 && !uri.endsWith("/")) {
        return moved(uri + "/");
      }
      if (club && SHARED.indexOf(first) === -1 && first !== club) {
        uri = "/" + club + uri;
      }
      request.uri = uri.endsWith("/") ? uri + "index.html" : uri;
      return request;
    }
  JS
}

resource "aws_cloudfront_response_headers_policy" "uploads_cors" {
  name = "${var.project_name}-uploads-cors"

  cors_config {
    access_control_allow_credentials = false
    origin_override                  = true
    access_control_max_age_sec       = 3000

    access_control_allow_headers {
      items = ["*"]
    }
    access_control_allow_methods {
      items = ["GET", "HEAD", "OPTIONS"]
    }
    access_control_allow_origins {
      items = [local.app_origin, local.local_dev_origin]
    }
  }
}

resource "aws_cloudfront_distribution" "sites" {
  enabled = true
  comment = "${var.project_name} published sites"

  # Access logs, counted into each club's visits (s3_logs.tf). Clubs' own
  # domains (club_domains.tf, a multi-tenant distribution) aren't logged.
  logging_config {
    bucket          = aws_s3_bucket.logs.bucket_domain_name
    prefix          = "sites/"
    include_cookies = false
  }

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

  # Uploaded images and videos: the editor reads an existing photo to make
  # its preview ("Make previews" in Albums), so these answer CORS GETs from
  # the editor's origin. Pages are left alone.
  ordered_cache_behavior {
    path_pattern               = "uploads/*"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    target_origin_id           = "s3-sites"
    viewer_protocol_policy     = "redirect-to-https"
    compress                   = true
    response_headers_policy_id = aws_cloudfront_response_headers_policy.uploads_cors.id
    min_ttl                    = 0
    default_ttl                = 3600
    max_ttl                    = 86400

    forwarded_values {
      query_string = false
      cookies {
        forward = "none"
      }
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

  # Club subdomains (sites_dns.tf), when sites_domain is set.
  aliases = local.sites_on_domain ? ["*.${var.sites_domain}"] : []

  viewer_certificate {
    cloudfront_default_certificate = local.sites_on_domain ? null : true
    acm_certificate_arn            = local.sites_on_domain ? aws_acm_certificate_validation.sites[0].certificate_arn : null
    ssl_support_method             = local.sites_on_domain ? "sni-only" : null
    minimum_protocol_version       = local.sites_on_domain ? "TLSv1.2_2021" : null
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
        # Both distributions: clubs' subdomains and their own domains (club_domains.tf).
        StringEquals = { "AWS:SourceArn" = [aws_cloudfront_distribution.sites.arn, aws_cloudformation_stack.club_domains.outputs["Arn"]] }
      }
    }]
  })
}

# shared/site.css minified by `npm run build` (frontend/scripts/
# build-site-css.js), which records the source's md5 beside it.
locals {
  site_css     = "${path.module}/build/site.css"
  site_css_md5 = "${path.module}/build/site.css.md5"
}

resource "aws_s3_object" "site_css" {
  bucket        = aws_s3_bucket.sites.id
  key           = "_assets/site.css"
  source        = local.site_css
  etag          = filemd5(local.site_css)
  content_type  = "text/css"
  cache_control = "no-cache"

  lifecycle {
    precondition {
      condition     = fileexists(local.site_css_md5) && trimspace(try(file(local.site_css_md5), "")) == filemd5("${path.module}/../shared/site.css")
      error_message = "infra/build/site.css is missing or older than shared/site.css - run `npm run build` in frontend/ before terraform plan."
    }
  }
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
