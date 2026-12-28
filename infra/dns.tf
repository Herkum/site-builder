# The editor's own domain (var.app_domain, e.g. team-manager.us): a
# certificate for it and www., and the DNS names pointing at the app
# distribution (s3_app.tf). The zone already exists (Route 53 made it when
# the domain was registered), so it's read, not managed. Published sites keep
# their CloudFront address: they must stay a different origin from the
# editor's (architecture.md, "Two origins").

locals {
  custom_domain = var.app_domain != ""
  app_names     = local.custom_domain ? [var.app_domain, "www.${var.app_domain}"] : []
}

data "aws_route53_zone" "app" {
  count = local.custom_domain ? 1 : 0
  name  = var.app_domain
}

resource "aws_acm_certificate" "app" {
  count                     = local.custom_domain ? 1 : 0
  provider                  = aws.us_east_1
  domain_name               = var.app_domain
  subject_alternative_names = ["www.${var.app_domain}"]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "app_cert_validation" {
  for_each = local.custom_domain ? {
    for dvo in aws_acm_certificate.app[0].domain_validation_options : dvo.domain_name => {
      name   = dvo.resource_record_name
      record = dvo.resource_record_value
      type   = dvo.resource_record_type
    }
  } : {}

  zone_id         = data.aws_route53_zone.app[0].zone_id
  name            = each.value.name
  type            = each.value.type
  records         = [each.value.record]
  ttl             = 60
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "app" {
  count                   = local.custom_domain ? 1 : 0
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.app[0].arn
  validation_record_fqdns = [for r in aws_route53_record.app_cert_validation : r.fqdn]
}

# team-manager.us and www.team-manager.us -> the editor. The distribution's
# function sends www. and the old CloudFront address to the bare domain.
resource "aws_route53_record" "app" {
  for_each = toset(local.app_names)
  zone_id  = data.aws_route53_zone.app[0].zone_id
  name     = each.value
  type     = "A"

  alias {
    name                   = aws_cloudfront_distribution.app.domain_name
    zone_id                = aws_cloudfront_distribution.app.hosted_zone_id
    evaluate_target_health = false
  }
}

output "platform_admin_login_url" {
  description = "The Platform Admin sign-in (lands in Platform)."
  value       = "${local.app_origin}/admin/login"
}
