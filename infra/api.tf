resource "aws_apigatewayv2_api" "api" {
  name          = "${var.project_name}-api"
  protocol_type = "HTTP"

  cors_configuration {
    allow_origins = [local.app_origin, local.local_dev_origin]
    allow_methods = ["GET", "POST", "PUT", "DELETE", "OPTIONS"]
    allow_headers = ["authorization", "content-type"]
  }
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.api.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = 100
    throttling_rate_limit  = 50
  }

  # Tighter limits where strangers can reach (abuse protection): the
  # unsubscribe link (no sign-in), joining a club, and uploads.
  dynamic "route_settings" {
    for_each = local.throttled_routes
    content {
      route_key              = route_settings.key
      throttling_burst_limit = route_settings.value.burst
      throttling_rate_limit  = route_settings.value.rate
    }
  }

  depends_on = [aws_apigatewayv2_route.route, aws_apigatewayv2_route.public]
}

locals {
  throttled_routes = {
    "POST /unsubscribe"                  = { burst = 10, rate = 2 }
    "POST /purchases/{purchase_id}/pay"  = { burst = 10, rate = 2 }
    "POST /purchases/{purchase_id}/code" = { burst = 10, rate = 2 }
    "POST /signin"                       = { burst = 20, rate = 5 }
    "GET /plans"                         = { burst = 20, rate = 5 }
    "POST /stripe/webhook"               = { burst = 50, rate = 20 }
    "POST /sites/{site_id}/family/join"  = { burst = 10, rate = 2 }
    "POST /uploads"                      = { burst = 20, rate = 5 }
  }
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.api.id
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]
  name             = "${var.project_name}-cognito-authorizer"

  jwt_configuration {
    audience = [aws_cognito_user_pool_client.editor.id]
    issuer   = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.users.id}"
  }
}

locals {
  # No per-resource GETs: GET /sites/{site_id} returns everything. Every route
  # needs a signed-in user (sites are static files). Declared per real method,
  # never ANY: ANY would send CORS preflight through the JWT authorizer.
  routes = {
    "GET /sites"                                             = "sites"
    "POST /sites"                                            = "club_manager"
    "GET /platform/clubs"                                    = "platform"
    "PUT /platform/clubs/{site_id}"                          = "platform"
    "GET /platform/purchases"                                = "platform"
    "GET /platform/log"                                      = "platform"
    "PUT /platform/purchases/{purchase_id}"                  = "platform"
    "POST /platform/grants"                                  = "platform"
    "GET /platform/plans"                                    = "platform"
    "POST /platform/plans"                                   = "platform"
    "PUT /platform/plans/{plan_id}"                          = "platform"
    "GET /platform/clubs/{site_id}"                          = "platform"
    "POST /platform/entities"                                = "platform"
    "PUT /platform/entities/{entity_id}"                     = "platform"
    "DELETE /platform/entities/{entity_id}"                  = "platform"
    "POST /platform/entities/{entity_id}/managers"           = "platform"
    "DELETE /platform/entities/{entity_id}/managers/{email}" = "platform"
    "POST /entities/{entity_id}/managers"                    = "club_manager"
    "DELETE /entities/{entity_id}/managers/{email}"          = "club_manager"
    "DELETE /platform/plans/{plan_id}"                       = "platform"
    "PUT /platform/plan-order"                               = "platform"
    "PUT /platform/prices"                                   = "platform"
    "GET /platform/codes"                                    = "platform"
    "POST /platform/codes"                                   = "platform"
    "PUT /platform/codes/{code}"                             = "platform"
    "GET /platform/addons"                                   = "platform"
    "GET /manager/clubs/{site_id}"                           = "club_manager"
    "GET /sites/{site_id}/usage"                             = "sites"
    "POST /manager/clubs/{site_id}/domain/search"            = "club_manager"
    "PUT /manager/clubs/{site_id}/website"                   = "club_manager"
    "GET /purchases"                                         = "club_manager"
    "POST /purchases"                                        = "club_manager"
    "GET /purchases/{purchase_id}"                           = "club_manager"
    "POST /purchases/{purchase_id}/code"                     = "club_manager"
    "POST /purchases/{purchase_id}/pay"                      = "club_manager"
    "POST /purchases/{purchase_id}/clubs"                    = "club_manager"
    "GET /sites/{site_id}"                                   = "sites"
    "PUT /sites/{site_id}"                                   = "sites"
    "PUT /sites/{site_id}/domain"                            = "sites"
    "POST /sites/{site_id}/domain/check"                     = "sites"
    "POST /sites/{site_id}/domain/search"                    = "sites"
    "POST /sites/{site_id}/domain/register"                  = "sites"
    "DELETE /sites/{site_id}/domain"                         = "sites"
    "DELETE /sites/{site_id}"                                = "sites"
    "POST /sites/{site_id}/pages"                            = "pages"
    "PUT /sites/{site_id}/pages/{page_id}"                   = "pages"
    "DELETE /sites/{site_id}/pages/{page_id}"                = "pages"
    "GET /sites/{site_id}/publish"                           = "publish"
    "POST /sites/{site_id}/publish"                          = "publish"
    "DELETE /sites/{site_id}/publish"                        = "publish"
    "POST /uploads"                                          = "uploads"
    "GET /sites/{site_id}/storage"                           = "uploads"
    "POST /sites/{site_id}/staff"                            = "staff"
    "PUT /sites/{site_id}/staff/{email}"                     = "staff"
    "DELETE /sites/{site_id}/staff/{email}"                  = "staff"
    "PUT /sites/{site_id}/access/{email}"                    = "staff"
    "POST /sites/{site_id}/seasons"                          = "seasons"
    "PUT /sites/{site_id}/seasons/{season_id}"               = "seasons"
    "DELETE /sites/{site_id}/seasons/{season_id}"            = "seasons"
    "POST /sites/{site_id}/teams"                            = "teams"
    "PUT /sites/{site_id}/teams/{team_id}"                   = "teams"
    "DELETE /sites/{site_id}/teams/{team_id}"                = "teams"
    "POST /sites/{site_id}/news"                             = "news"
    "PUT /sites/{site_id}/news/{post_id}"                    = "news"
    "DELETE /sites/{site_id}/news/{post_id}"                 = "news"
    "POST /sites/{site_id}/schedule"                         = "schedule"
    "PUT /sites/{site_id}/schedule/{game_id}"                = "schedule"
    "GET /sites/{site_id}/scores"                            = "schedule"
    "DELETE /sites/{site_id}/schedule/{game_id}"             = "schedule"
    "POST /sites/{site_id}/players"                          = "players"
    "PUT /sites/{site_id}/players/{player_id}"               = "players"
    "DELETE /sites/{site_id}/players/{player_id}"            = "players"
    "POST /sites/{site_id}/locations"                        = "locations"
    "PUT /sites/{site_id}/locations/{location_id}"           = "locations"
    "DELETE /sites/{site_id}/locations/{location_id}"        = "locations"
    "POST /sites/{site_id}/albums"                           = "albums"
    "PUT /sites/{site_id}/albums/{album_id}"                 = "albums"
    "DELETE /sites/{site_id}/albums/{album_id}"              = "albums"
    "POST /sites/{site_id}/sponsors"                         = "sponsors"
    "PUT /sites/{site_id}/sponsors/{sponsor_id}"             = "sponsors"
    "DELETE /sites/{site_id}/sponsors/{sponsor_id}"          = "sponsors"
    "PUT /sites/{site_id}/sponsor-tiers"                     = "sponsors"
    "GET /sites/{site_id}/sponsorship"                       = "sponsors"
    "PUT /sites/{site_id}/sponsorship/{sponsor_id}"          = "sponsors"
    "POST /sites/{site_id}/sponsorship/{sponsor_id}/events"  = "sponsors"
    "GET /sites/{site_id}/family"                            = "family"
    "PUT /sites/{site_id}/family/players/{player_id}"        = "family"
    "PUT /sites/{site_id}/family/families/{family_id}"       = "family"
    "POST /sites/{site_id}/families"                         = "families"
    "PUT /sites/{site_id}/families/{family_id}"              = "families"
    "DELETE /sites/{site_id}/families/{family_id}"           = "families"

    "POST /sites/{site_id}/programs"                              = "registrations"
    "PUT /sites/{site_id}/programs/{program_id}"                  = "registrations"
    "DELETE /sites/{site_id}/programs/{program_id}"               = "registrations"
    "POST /sites/{site_id}/registrations"                         = "registrations"
    "PUT /sites/{site_id}/registrations/{registration_id}"        = "registrations"
    "DELETE /sites/{site_id}/registrations/{registration_id}"     = "registrations"
    "GET /sites/{site_id}/family/registrations"                   = "registrations"
    "POST /sites/{site_id}/family/registrations"                  = "registrations"
    "PUT /sites/{site_id}/family/registrations/{registration_id}" = "registrations"
    "POST /sites/{site_id}/family/registrations/code"             = "registrations"
    "GET /sites/{site_id}/family/join"                            = "family"
    "POST /sites/{site_id}/family/join"                           = "family"
    "POST /sites/{site_id}/discounts"                             = "registrations"
    "PUT /sites/{site_id}/discounts/{code}"                       = "registrations"
    "DELETE /sites/{site_id}/discounts/{code}"                    = "registrations"

    "GET /sites/{site_id}/messages" = "messages"
    # Team albums (team_albums.py): team-only, private files.
    "GET /sites/{site_id}/team-albums/{team_id}"                                                  = "messages"
    "POST /sites/{site_id}/team-albums/{team_id}"                                                 = "messages"
    "PUT /sites/{site_id}/team-albums/{team_id}/{album_id}"                                       = "messages"
    "DELETE /sites/{site_id}/team-albums/{team_id}/{album_id}"                                    = "messages"
    "POST /sites/{site_id}/team-albums/{team_id}/{album_id}/uploads"                              = "messages"
    "POST /sites/{site_id}/team-albums/{team_id}/{album_id}/items/{item_id}"                      = "messages"
    "GET /sites/{site_id}/outbox"                                                                 = "messages"
    "POST /sites/{site_id}/outbox"                                                                = "messages"
    "PUT /sites/{site_id}/outbox-lists"                                                           = "messages"
    "PUT /sites/{site_id}/outbox/{outbox_id}"                                                     = "messages"
    "DELETE /sites/{site_id}/outbox/{outbox_id}"                                                  = "messages"
    "GET /sites/{site_id}/messages/{team_id}/{channel}"                                           = "messages"
    "POST /sites/{site_id}/messages/{team_id}/{channel}"                                          = "messages"
    "DELETE /sites/{site_id}/messages/{team_id}/{channel}/{message_id}"                           = "messages"
    "POST /sites/{site_id}/messages/{team_id}/{channel}/attachments"                              = "messages"
    "POST /sites/{site_id}/messages/{team_id}/{channel}/{message_id}/attachments/{attachment_id}" = "messages"

    "GET /sites/{site_id}/billing"            = "billing"
    "GET /sites/{site_id}/tasks"              = "tasks"
    "GET /sites/{site_id}/audit"              = "audit"
    "GET /sites/{site_id}/family/preferences" = "contacts"
    "PUT /sites/{site_id}/family/preferences" = "contacts"
    "GET /sites/{site_id}/preferences"        = "contacts"
    "POST /sites/{site_id}/preferences"       = "contacts"
    "POST /sites/{site_id}/billing"           = "billing"
    "PUT /sites/{site_id}/billing/{entry_id}" = "billing"
    "GET /sites/{site_id}/family/billing"     = "billing"
    # A parent's cart (registrations and store items to pay for).
    "GET /sites/{site_id}/family/billing/cart" = "billing"
    "PUT /sites/{site_id}/family/billing/cart" = "billing"
    # Online payments: open a checkout, read it, and (mock provider) pay it.
    "POST /sites/{site_id}/family/billing/checkout"                  = "billing"
    "GET /sites/{site_id}/family/billing/checkout/{payment_id}"      = "billing"
    "POST /sites/{site_id}/family/billing/checkout/{payment_id}/pay" = "billing"
    "GET /sites/{site_id}/give"                                      = "billing"
    "POST /sites/{site_id}/give/checkout"                            = "billing"
    "GET /sites/{site_id}/give/checkout/{payment_id}"                = "billing"
    "POST /sites/{site_id}/give/checkout/{payment_id}/pay"           = "billing"
    "POST /sites/{site_id}/family/billing/code"                      = "billing"
    "PUT /sites/{site_id}/billing/settings"                          = "billing"
    "POST /sites/{site_id}/billing/schedules"                        = "billing"
    "PUT /sites/{site_id}/billing/schedules/{schedule_id}"           = "billing"
    "DELETE /sites/{site_id}/billing/schedules/{schedule_id}"        = "billing"

    "GET /sites/{site_id}/signups"                               = "signups"
    "POST /sites/{site_id}/signups"                              = "signups"
    "PUT /sites/{site_id}/signups/{sheet_id}"                    = "signups"
    "DELETE /sites/{site_id}/signups/{sheet_id}"                 = "signups"
    "POST /sites/{site_id}/signups/{sheet_id}/message"           = "signups"
    "POST /sites/{site_id}/signups/{sheet_id}/slots/{slot_id}"   = "signups"
    "DELETE /sites/{site_id}/signups/{sheet_id}/slots/{slot_id}" = "signups"

    "GET /sites/{site_id}/players/{player_id}/files"                     = "files"
    "POST /sites/{site_id}/players/{player_id}/files"                    = "files"
    "PUT /sites/{site_id}/players/{player_id}/files/{file_id}"           = "files"
    "DELETE /sites/{site_id}/players/{player_id}/files/{file_id}"        = "files"
    "POST /sites/{site_id}/players/{player_id}/files/{file_id}/download" = "files"

    "GET /sites/{site_id}/families/{family_id}/files"                     = "files"
    "POST /sites/{site_id}/families/{family_id}/files"                    = "files"
    "PUT /sites/{site_id}/families/{family_id}/files/{file_id}"           = "files"
    "DELETE /sites/{site_id}/families/{family_id}/files/{file_id}"        = "files"
    "POST /sites/{site_id}/families/{family_id}/files/{file_id}/download" = "files"
  }
}

resource "aws_apigatewayv2_integration" "function" {
  for_each               = local.functions
  api_id                 = aws_apigatewayv2_api.api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.function[each.key].invoke_arn
  payload_format_version = "2.0"
}

resource "aws_lambda_permission" "allow_apigw_invoke" {
  for_each      = local.functions
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function[each.key].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.api.execution_arn}/*/*"
}

resource "aws_apigatewayv2_route" "route" {
  for_each  = local.routes
  api_id    = aws_apigatewayv2_api.api.id
  route_key = each.key

  target = "integrations/${aws_apigatewayv2_integration.function[each.value].id}"
  # Cognito's tokens only, or ours too once a provider is on (signin.tf).
  authorization_type = local.signin_enabled ? "CUSTOM" : "JWT"
  authorizer_id      = local.signin_enabled ? aws_apigatewayv2_authorizer.app.id : aws_apigatewayv2_authorizer.cognito.id
}

# The only routes without a sign-in: signing in, an email's unsubscribe
# link, which must work without one (CAN-SPAM; the contacts Lambda checks the
# link's signed token), the plans on sale, for the signed-out page's Buy a
# club (names, prices and limits only), and Stripe's webhook.
locals {
  public_routes = {
    "POST /unsubscribe" = "contacts"
    "POST /signin"      = "signin"
    "GET /plans"        = "club_manager"
    # Stripe's events (checked by their signature; purchases.stripe_webhook).
    "POST /stripe/webhook" = "sites"
  }
}

resource "aws_apigatewayv2_route" "public" {
  for_each  = local.public_routes
  api_id    = aws_apigatewayv2_api.api.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.function[each.value].id}"
}

output "api_base_url" {
  value = aws_apigatewayv2_stage.default.invoke_url
}
