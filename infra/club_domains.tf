# Club websites on domains the clubs own (sites Lambda domains.py; plans'
# own_domain). A multi-tenant distribution (CloudFront SaaS Manager): each
# club domain is a tenant the sites Lambda makes, its `slug` parameter the
# origin path, so www.lincolnhoops.org/about/ is the bucket's lincoln/about/.
# CloudFront issues each tenant's certificate once the club's CNAME points at
# the default connection group's routing endpoint. The Terraform provider
# (5.x) has no multi-tenant distribution, so it's a CloudFormation stack.
# The sites distribution (s3_sites.tf) is unchanged. Needs sites_domain
# (its certificate, below).

# Pages carry no-cache (publish Lambda); the host is in the key, so two
# clubs' /about/ never share a cached copy (the docs don't promise tenants
# get their own cache). The function puts it in x-club-host: forwarding Host
# itself would break the S3 origin.
resource "aws_cloudfront_cache_policy" "club_domains" {
  name        = "${var.project_name}-club-domains"
  min_ttl     = 0
  default_ttl = 3600
  max_ttl     = 86400

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true
    cookies_config {
      cookie_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "none"
    }
    headers_config {
      header_behavior = "whitelist"
      headers {
        items = ["x-club-host"]
      }
    }
  }
}

# /x/ -> /x/index.html, /x -> /x/ (as sites_index), and the host for the
# cache key. No lookup: the tenant's origin path picks the club's folder.
resource "aws_cloudfront_function" "club_domains" {
  name    = "${var.project_name}-club-domains"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    function handler(event) {
      var request = event.request;
      var uri = request.uri;
      var host = request.headers.host ? request.headers.host.value.toLowerCase() : "";
      request.headers["x-club-host"] = { value: host };
      if (uri.split("/").pop().indexOf(".") === -1 && !uri.endsWith("/")) {
        return { statusCode: 301, statusDescription: "Moved Permanently", headers: { location: { value: uri + "/" } } };
      }
      if (uri.endsWith("/")) request.uri = uri + "index.html";
      return request;
    }
  JS
}

locals {
  club_domains_behavior = {
    ViewerProtocolPolicy = "redirect-to-https"
    AllowedMethods       = ["GET", "HEAD"]
    CachedMethods        = ["GET", "HEAD"]
    Compress             = true
    CachePolicyId        = aws_cloudfront_cache_policy.club_domains.id
  }
  club_domains_origin = {
    DomainName            = aws_s3_bucket.sites.bucket_regional_domain_name
    OriginAccessControlId = aws_cloudfront_origin_access_control.sites.id
    S3OriginConfig        = { OriginAccessIdentity = "" }
  }
}

resource "aws_cloudformation_stack" "club_domains" {
  name = "${var.project_name}-club-domains"
  template_body = jsonencode({
    AWSTemplateFormatVersion = "2010-09-09"
    # CloudFormation ignores a change to Description alone ("No updates are
    # to be performed"), so a rename here never applies and shows in every plan.
    Description = "Site Builder: club websites on their own domains (club_domains.tf)"
    Resources = {
      Distribution = {
        Type = "AWS::CloudFront::Distribution"
        Properties = {
          DistributionConfig = {
            Comment        = "${var.project_name} club domains"
            Enabled        = true
            HttpVersion    = "http2and3"
            ConnectionMode = "tenant-only"
            TenantConfig = {
              ParameterDefinitions = [{
                Name       = "slug"
                Definition = { StringSchema = { Required = true, Comment = "The club's folder in the sites bucket" } }
              }]
            }
            Origins = [
              merge(local.club_domains_origin, { Id = "club", OriginPath = "/{{slug}}" }),
              # Shared by every site: the stylesheet, 404 page and uploads.
              merge(local.club_domains_origin, { Id = "shared" }),
            ]
            DefaultCacheBehavior = merge(local.club_domains_behavior, {
              TargetOriginId       = "club"
              FunctionAssociations = [{ EventType = "viewer-request", FunctionARN = aws_cloudfront_function.club_domains.arn }]
            })
            CacheBehaviors = [for path in ["_assets/*", "uploads/*"] : merge(local.club_domains_behavior, {
              PathPattern    = path
              TargetOriginId = "shared"
            })]
            # Required (CloudFront refuses its SSLv3 default here), never
            # shown: the distribution has no address; each tenant has its
            # own certificate. AWS's example uses a wildcard like this one.
            ViewerCertificate = {
              AcmCertificateArn      = aws_acm_certificate_validation.sites[0].certificate_arn
              SslSupportMethod       = "sni-only"
              MinimumProtocolVersion = "TLSv1.2_2021"
            }
            CustomErrorResponses = [for code in [403, 404] : {
              ErrorCode        = code
              ResponseCode     = 404
              ResponsePagePath = "/_assets/404.html"
            }]
          }
        }
      }
    }
    Outputs = {
      DistributionId = { Value = { Ref = "Distribution" } }
      Arn            = { Value = { "Fn::Sub" = "arn:aws:cloudfront::$${AWS::AccountId}:distribution/$${Distribution}" } }
    }
  })
}

output "club_domains_distribution_id" {
  description = "The multi-tenant distribution club-owned domains are tenants of."
  value       = aws_cloudformation_stack.club_domains.outputs["DistributionId"]
}
