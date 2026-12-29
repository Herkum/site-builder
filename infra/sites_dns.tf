# Club websites on their own domain (var.sites_domain): every club at
# https://<slug>.<sites_domain>/, served by the sites distribution with one
# wildcard certificate. The slug is the subdomain, so nothing is looked up:
# the sites function (s3_sites.tf) maps lincoln.<domain>/about/ to the
# bucket's lincoln/about/ and sends old <cloudfront>/<slug>/... links there.
# Off while sites_domain is "". Keep it a domain apart from the editor's
# (architecture.md, "Two origins").

locals {
  sites_on_domain = var.sites_domain != ""
  sites_zone_name = var.sites_zone != "" ? var.sites_zone : var.sites_domain
}

data "aws_route53_zone" "sites" {
  count = local.sites_on_domain ? 1 : 0
  name  = local.sites_zone_name
}

resource "aws_acm_certificate" "sites" {
  count             = local.sites_on_domain ? 1 : 0
  provider          = aws.us_east_1
  domain_name       = "*.${var.sites_domain}"
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "sites_cert_validation" {
  for_each = local.sites_on_domain ? {
    for dvo in aws_acm_certificate.sites[0].domain_validation_options : dvo.domain_name => {
      name   = dvo.resource_record_name
      record = dvo.resource_record_value
      type   = dvo.resource_record_type
    }
  } : {}

  zone_id         = data.aws_route53_zone.sites[0].zone_id
  name            = each.value.name
  type            = each.value.type
  records         = [each.value.record]
  ttl             = 60
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "sites" {
  count                   = local.sites_on_domain ? 1 : 0
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.sites[0].arn
  validation_record_fqdns = [for r in aws_route53_record.sites_cert_validation : r.fqdn]
}

# *.<sites_domain> -> the sites distribution (IPv4 and IPv6). Names with
# their own records (www., the editor's) still go where those say.
resource "aws_route53_record" "sites" {
  for_each = local.sites_on_domain ? toset(["A", "AAAA"]) : toset([])
  zone_id  = data.aws_route53_zone.sites[0].zone_id
  name     = "*.${var.sites_domain}"
  type     = each.value

  alias {
    name                   = aws_cloudfront_distribution.sites.domain_name
    zone_id                = aws_cloudfront_distribution.sites.hosted_zone_id
    evaluate_target_health = false
  }
}

output "sites_address" {
  description = "Where a club's website is: <slug> replaced by its address."
  value       = local.sites_on_domain ? "https://<slug>.${var.sites_domain}/" : "${local.sites_origin}/<slug>/"
}
