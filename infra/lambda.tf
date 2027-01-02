locals {
  logs_statement = {
    Effect   = "Allow"
    Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
    Resource = "arn:aws:logs:${var.aws_region}:${local.account_id}:*"
  }

  # Every function checks the caller's Staff row before touching a club.
  staff_read_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query"]
    Resource = [aws_dynamodb_table.staff.arn, "${aws_dynamodb_table.staff.arn}/index/*"]
  }

  # ...and its club's row: a club stopped for not renewing (common.club_stopped)
  # lets no one in (staff_member, access_blocked).
  sites_read_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem"]
    Resource = aws_dynamodb_table.sites.arn
  }

  # Serialize family activations across Parents, My Family and Registration.
  family_limit_lock_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:UpdateItem"]
    Resource = aws_dynamodb_table.sites.arn
    Condition = {
      "ForAllValues:StringEquals" = {
        "dynamodb:Attributes" = ["site_id", "family_limit_lock", "family_limit_lock_owner"]
      }
    }
  }

  # Built from the name: referencing aws_lambda_function.function["publish"]
  # from the same for_each would be a cycle.
  publish_function_name = "${var.project_name}-publish"
  publish_function_arn  = "arn:aws:lambda:${var.aws_region}:${local.account_id}:function:${local.publish_function_name}"

  # Club data saves ask the publish Lambda to refresh the live site.
  invoke_publish_statement = {
    Effect   = "Allow"
    Action   = ["lambda:InvokeFunction"]
    Resource = local.publish_function_arn
  }

  record_activity_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:PutItem"]
    Resource = aws_dynamodb_table.file_log.arn
  }

  club_tables_env = {
    # Club websites at https://<slug>.<sites_domain>/ (sites_dns.tf); "" = off.
    SITES_DOMAIN               = var.sites_domain
    SITES_TABLE_NAME           = aws_dynamodb_table.sites.name
    SITE_VISITS_TABLE_NAME     = aws_dynamodb_table.site_visits.name
    PAGES_TABLE_NAME           = aws_dynamodb_table.pages.name
    STAFF_TABLE_NAME           = aws_dynamodb_table.staff.name
    SEASONS_TABLE_NAME         = aws_dynamodb_table.seasons.name
    TEAMS_TABLE_NAME           = aws_dynamodb_table.teams.name
    NEWS_TABLE_NAME            = aws_dynamodb_table.news.name
    SCHEDULE_TABLE_NAME        = aws_dynamodb_table.schedule.name
    PLAYERS_TABLE_NAME         = aws_dynamodb_table.players.name
    LOCATIONS_TABLE_NAME       = aws_dynamodb_table.locations.name
    ALBUMS_TABLE_NAME          = aws_dynamodb_table.albums.name
    SPONSORS_TABLE_NAME        = aws_dynamodb_table.sponsors.name
    PUBLISHED_PAGES_TABLE_NAME = aws_dynamodb_table.published_pages.name
    FAMILY_TABLE_NAME          = aws_dynamodb_table.family.name
    FAMILIES_TABLE_NAME        = aws_dynamodb_table.families.name
    PLAYER_FILES_TABLE_NAME    = aws_dynamodb_table.player_files.name
    FILE_LOG_TABLE_NAME        = aws_dynamodb_table.file_log.name
    ACCESS_BLOCKS_TABLE_NAME   = aws_dynamodb_table.access_blocks.name
    PROGRAMS_TABLE_NAME        = aws_dynamodb_table.programs.name
    REGISTRATIONS_TABLE_NAME   = aws_dynamodb_table.registrations.name
    MESSAGES_TABLE_NAME        = aws_dynamodb_table.messages.name
    SIGNUPS_TABLE_NAME         = aws_dynamodb_table.signups.name
    OUTBOX_TABLE_NAME          = aws_dynamodb_table.outbox.name
    PEOPLE_TABLE_NAME          = aws_dynamodb_table.people.name
    BILL_SCHEDULES_TABLE_NAME  = aws_dynamodb_table.bill_schedules.name
    CARTS_TABLE_NAME           = aws_dynamodb_table.carts.name
    LEDGER_TABLE_NAME          = aws_dynamodb_table.ledger.name
    PAYMENTS_TABLE_NAME        = aws_dynamodb_table.payments.name
    DISCOUNTS_TABLE_NAME       = aws_dynamodb_table.discounts.name
    AUDIT_TABLE_NAME           = aws_dynamodb_table.audit.name
    CONTACT_PREFS_TABLE_NAME   = aws_dynamodb_table.contact_prefs.name
    UPLOADS_TABLE_NAME         = aws_dynamodb_table.uploads.name
    EMAIL_TOKEN_SECRET_PARAM   = aws_ssm_parameter.email_token_secret.name
    PUBLISH_FUNCTION_NAME      = local.publish_function_name
    # Platform safety (sites, publish): who approves clubs and takes sites
    # down, and the per-account club limit.
    PLATFORM_ADMINS       = join(",", [for e in var.platform_admins : lower(e)])
    MAX_CLUBS_PER_ACCOUNT = tostring(var.max_clubs_per_account)
    # Emails (common.send_email): test mode through SNS until SES.
    EMAIL_TOPIC_ARN = local.email_topic_arn
    APP_ORIGIN      = local.app_origin
  }

  # One person across teams (common.sync_person): read the person's other
  # rows, rewrite the People record.
  people_write_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:Query", "dynamodb:PutItem"]
    Resource = [aws_dynamodb_table.people.arn, aws_dynamodb_table.players.arn]
  }

  # Family roles are refused for emails an admin disabled (Edit Access).
  access_blocks_read_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem"]
    Resource = aws_dynamodb_table.access_blocks.arn
  }

  # Families' sign-in emails reach a Parent's checks (common.caller_families).
  # Every function appends to the audit log (common.audited); nothing
  # updates or deletes it but club deletion (sites).
  audit_write_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:PutItem"]
    Resource = aws_dynamodb_table.audit.arn
  }

  families_read_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query"]
    Resource = aws_dynamodb_table.families.arn
  }

  # Players, teams, and families keep the Family index in step with their emails.
  family_write_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:PutItem", "dynamodb:DeleteItem"]
    Resource = aws_dynamodb_table.family.arn
  }

  # The family portal records when each email last opened it (last_seen).
  family_seen_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:UpdateItem"]
    Resource = aws_dynamodb_table.family.arn
  }

  # The sites Lambda's settings, which Platform Admin's Lambda shares: the same
  # tables, buckets, Stripe and Route 53 (platform-admin/architecture.md,
  # step 5; narrowing its IAM to what /platform needs is later work).
  sites_function = {
    env = merge(local.club_tables_env, {
      SLUGS_TABLE_NAME = aws_dynamodb_table.slugs.name
      SITES_BUCKET     = aws_s3_bucket.sites.id
      FILES_BUCKET     = aws_s3_bucket.player_files.id
      # Buying clubs (purchases.py).
      CLUB_PURCHASES_TABLE_NAME = aws_dynamodb_table.club_purchases.name
      CLUB_PLANS_TABLE_NAME     = aws_dynamodb_table.club_plans.name
      CLUB_ADDONS_TABLE_NAME    = aws_dynamodb_table.club_addons.name
      CLUB_CODES_TABLE_NAME     = aws_dynamodb_table.club_codes.name
      CLUB_ENTITIES_TABLE_NAME  = aws_dynamodb_table.club_entities.name
      PAYMENT_PROVIDER          = var.payment_provider
      # Buying clubs by card through Stripe (stripe.tf); "" = as Billing.
      CLUB_PAYMENT_PROVIDER = var.club_payment_provider
      STRIPE_KEYS_PARAM     = aws_ssm_parameter.stripe_keys.name
      # Clubs' own domains (domains.py, club_domains.tf).
      CLUB_DOMAINS_DISTRIBUTION_ID = aws_cloudformation_stack.club_domains.outputs["DistributionId"]
      # Club website visits (visits.py): the sites distribution's logs.
      LOGS_BUCKET           = aws_s3_bucket.logs.id
      SITES_DISTRIBUTION_ID = aws_cloudfront_distribution.sites.id
    })
    statements = [
      # Clubs' own domains (domains.py): a tenant per domain on the
      # club-domains distribution, with a certificate CloudFront manages.
      {
        Effect = "Allow"
        Action = ["cloudfront:CreateDistributionTenant", "cloudfront:GetDistributionTenant", "cloudfront:UpdateDistributionTenant",
        "cloudfront:DeleteDistributionTenant", "cloudfront:GetManagedCertificateDetails", "cloudfront:ListConnectionGroups"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["acm:RequestCertificate", "acm:DescribeCertificate", "acm:DeleteCertificate"]
        Resource = "*"
      },
      # Domains we register for clubs (domain_buy.py): Route 53 Domains
      # charges our account; the registration makes a zone we point at the
      # club's tenant. Clubs keep them: never DeleteDomain.
      {
        Effect = "Allow"
        Action = ["route53domains:CheckDomainAvailability", "route53domains:ListPrices", "route53domains:RegisterDomain",
          "route53domains:GetOperationDetail", "route53domains:DisableDomainAutoRenew", "route53domains:EnableDomainAutoRenew",
        "route53domains:GetDomainSuggestions"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["route53:ListHostedZonesByName", "route53:ChangeResourceRecordSets"]
        Resource = "*"
      },
      # Released domains waiting for their tenant to be deleted (domains.daily).
      {
        Effect   = "Allow"
        Action   = ["dynamodb:Scan"]
        Resource = aws_dynamodb_table.slugs.arn
      },
      # Album space, for plan limits (common.album_bytes): team albums'
      # files. (The sites bucket's listing is below, for club deletion.)
      {
        Effect    = "Allow"
        Action    = ["s3:ListBucket"]
        Resource  = aws_s3_bucket.player_files.arn
        Condition = { StringLike = { "s3:prefix" = ["files/*/teams/*"] } }
      },
      # Stripe's keys (stripe.tf), for buying clubs by card.
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = aws_ssm_parameter.stripe_keys.arn
      },
      # What clubs paid (Scan: Platform › Purchases). No DeleteItem.
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:Scan"]
        Resource = [aws_dynamodb_table.club_purchases.arn, "${aws_dynamodb_table.club_purchases.arn}/index/*"]
      },
      # Plans clubs are bought on (Platform › Plans; plans.py). DeleteItem:
      # only a plan never bought (plans.delete).
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Scan", "dynamodb:DeleteItem"]
        Resource = aws_dynamodb_table.club_plans.arn
      },
      # Club website visits (visits.py): read the sites distribution's
      # logs, write a row a club a day.
      {
        Effect    = "Allow"
        Action    = ["s3:ListBucket"]
        Resource  = aws_s3_bucket.logs.arn
        Condition = { StringLike = { "s3:prefix" = ["sites/*"] } }
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.logs.arn}/sites/*"
      },
      {
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:Query"]
        Resource = aws_dynamodb_table.site_visits.arn
      },
      # Add-ons clubs buy on top of their plan (Platform › Add-ons; addons.py). No DeleteItem.
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Scan"]
        Resource = aws_dynamodb_table.club_addons.arn
      },
      # Discount codes for buying a club (Platform › Codes; codes.py). No DeleteItem.
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Scan"]
        Resource = aws_dynamodb_table.club_codes.arn
      },
      # Who owns clubs (Platform › Clubs; entities.py). DeleteItem: only an
      # entity with no clubs.
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Scan", "dynamodb:DeleteItem"]
        Resource = aws_dynamodb_table.club_entities.arn
      },
      # Saving Club Info refreshes the live site ({{club.*}} tags).
      local.invoke_publish_statement,
      # Creates and deletes clubs, so it writes every club table.
      {
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:BatchWriteItem"]
        Resource = [
          aws_dynamodb_table.sites.arn,
          aws_dynamodb_table.slugs.arn,
          aws_dynamodb_table.pages.arn,
          aws_dynamodb_table.staff.arn,
          aws_dynamodb_table.seasons.arn,
          aws_dynamodb_table.teams.arn,
          aws_dynamodb_table.news.arn,
          aws_dynamodb_table.schedule.arn,
          aws_dynamodb_table.published_pages.arn,
          aws_dynamodb_table.players.arn,
          aws_dynamodb_table.families.arn,
          aws_dynamodb_table.locations.arn,
          aws_dynamodb_table.albums.arn,
          aws_dynamodb_table.sponsors.arn,
          aws_dynamodb_table.family.arn,
          "${aws_dynamodb_table.family.arn}/index/*",
          aws_dynamodb_table.player_files.arn,
          aws_dynamodb_table.file_log.arn,
          aws_dynamodb_table.access_blocks.arn,
          aws_dynamodb_table.programs.arn,
          aws_dynamodb_table.registrations.arn,
          aws_dynamodb_table.messages.arn,
          aws_dynamodb_table.signups.arn,
          aws_dynamodb_table.outbox.arn,
          aws_dynamodb_table.people.arn,
          aws_dynamodb_table.bill_schedules.arn,
          aws_dynamodb_table.carts.arn,
          aws_dynamodb_table.ledger.arn,
          aws_dynamodb_table.payments.arn,
          aws_dynamodb_table.discounts.arn,
          aws_dynamodb_table.audit.arn,
          aws_dynamodb_table.contact_prefs.arn,
          aws_dynamodb_table.uploads.arn,
        ]
      },
      # Club edits (Club Info, Website Style) are conditional updates of
      # the site row, so a stale editor can't overwrite a newer save.
      # Scan: the platform admins' list of every club.
      {
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem", "dynamodb:Scan"]
        Resource = aws_dynamodb_table.sites.arn
      },
      # Scan: the platform admins' list of Club Managers.
      {
        Effect   = "Allow"
        Action   = ["dynamodb:Scan"]
        Resource = aws_dynamodb_table.staff.arn
      },
      # Deleting a club also removes every version of its player files.
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucketVersions"]
        Resource = aws_s3_bucket.player_files.arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:DeleteObjectVersion"]
        Resource = "${aws_s3_bucket.player_files.arn}/files/*"
      },
      # Deleting a club archives its audit log first (archives/<site_id>/,
      # outside files/, so the deletion can't remove it).
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.player_files.arn}/archives/*"
      },
      # Deleting a club also removes its published files.
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.sites.arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:DeleteObject"]
        Resource = "${aws_s3_bucket.sites.arn}/*"
      },
    ]
  }

  # One function per resource (backend/functions/<key>/). `statements` add to
  # its role beyond Logs and the Staff read.
  functions = {
    sites = local.sites_function

    # Platform Admin: the /platform routes (api.tf), from platform-admin/backend
    # and common/backend (function_sources), with the sites Lambda's settings.
    platform = local.sites_function

    # Club Manager: buying and paying for clubs, My Clubs, an organization's
    # own Club Managers, creating a club (api.tf), from club-manager/backend
    # and common/backend (function_sources), with the sites Lambda's settings
    # (club-manager/architecture.md, step 5).
    club_manager = local.sites_function

    pages = {
      env = local.club_tables_env
      statements = [
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query"]
          Resource = aws_dynamodb_table.pages.arn
        },
      ]
    }

    publish = {
      timeout = 60
      env = merge(local.club_tables_env, {
        SITES_BUCKET = aws_s3_bucket.sites.id
        SITES_ORIGIN = local.sites_origin
        APP_ORIGIN   = local.app_origin
      })
      statements = [
        # Scan: the nightly check lists published clubs.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:Scan"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem"]
          Resource = aws_dynamodb_table.published_pages.arn
        },
        # The nightly check fans out one async invocation per club.
        local.invoke_publish_statement,
        # Pages, plus the club data that blocks render.
        {
          Effect = "Allow"
          Action = ["dynamodb:Query"]
          Resource = [
            aws_dynamodb_table.pages.arn,
            aws_dynamodb_table.news.arn,
            aws_dynamodb_table.schedule.arn,
            aws_dynamodb_table.teams.arn,
            aws_dynamodb_table.players.arn,
            aws_dynamodb_table.locations.arn,
            aws_dynamodb_table.albums.arn,
            aws_dynamodb_table.sponsors.arn,
            # Registration blocks: open programs, dates from their season.
            aws_dynamodb_table.programs.arn,
            aws_dynamodb_table.seasons.arn,
          ]
        },
        {
          Effect   = "Allow"
          Action   = ["s3:ListBucket"]
          Resource = aws_s3_bucket.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["s3:PutObject", "s3:DeleteObject"]
          Resource = "${aws_s3_bucket.sites.arn}/*"
        },
      ]
    }

    staff = {
      env = local.club_tables_env
      statements = [
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.staff.arn
        },
        # Removing someone unassigns them from the teams they coached.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query", "dynamodb:PutItem"]
          Resource = aws_dynamodb_table.teams.arn
        },
        # Disabling and re-enabling access (Edit Access).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.access_blocks.arn
        },
      ]
    }

    seasons = {
      env = local.club_tables_env
      statements = [
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.seasons.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.teams.arn
        },
      ]
    }

    teams = {
      env = merge(local.club_tables_env, { SITES_ORIGIN = local.sites_origin })
      statements = [
        local.invoke_publish_statement,
        # Uploads: a Team Parent's suggested team photo must be their own.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.seasons.arn, aws_dynamodb_table.uploads.arn, aws_dynamodb_table.players.arn]
        },
        # Query: which teams flag a Team Parent.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query"]
          Resource = aws_dynamodb_table.teams.arn
        },
        # A team with games or players can't be deleted.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = [aws_dynamodb_table.schedule.arn, aws_dynamodb_table.players.arn, aws_dynamodb_table.seasons.arn]
        },
        local.family_write_statement,
        local.access_blocks_read_statement,
        # Team flags require an active parent on this team.
        local.families_read_statement,
        # caller_families: a Team Parent suggesting the team photo.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.family.arn
        },
      ]
    }

    schedule = {
      env = local.club_tables_env
      statements = [
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.teams.arn, aws_dynamodb_table.locations.arn, aws_dynamodb_table.albums.arn, aws_dynamodb_table.sponsors.arn]
        },
        # Query: counting a sponsor's events against its level's limit.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query"]
          Resource = aws_dynamodb_table.schedule.arn
        },
        # Recheck parent access and current roster membership for team events.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.families.arn, aws_dynamodb_table.players.arn]
        },
        # Query locations: the places of a Scorekeeper's games (GET .../scores).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = [aws_dynamodb_table.teams.arn, aws_dynamodb_table.family.arn, aws_dynamodb_table.locations.arn]
        },
        local.access_blocks_read_statement,
      ]
    }

    news = {
      env = local.club_tables_env
      statements = [
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.albums.arn]
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.news.arn
        },
      ]
    }

    players = {
      env = local.club_tables_env
      statements = [
        local.record_activity_statement,
        local.people_write_statement,
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.teams.arn]
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.players.arn
        },
        local.family_write_statement,
        # A player with files can't be deleted.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = "${aws_dynamodb_table.player_files.arn}/index/*"
        },
        # Team Managers place only children whose registration was accepted.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.registrations.arn
        },
      ]
    }

    # Sponsors and the club's sponsor tiers (admins, content editors).
    sponsors = {
      env = merge(local.club_tables_env, { SITES_ORIGIN = local.sites_origin })
      statements = [
        local.invoke_publish_statement,
        local.access_blocks_read_statement,
        # Sponsors' own screen: their Family index rows; a logo must be
        # their own upload; an approved event becomes a club event.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.family.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = aws_dynamodb_table.uploads.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query", "dynamodb:PutItem"]
          Resource = aws_dynamodb_table.schedule.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect = "Allow"
          # Query: sponsors follow their level's new name.
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query"]
          Resource = aws_dynamodb_table.sponsors.arn
        },
      ]
    }

    # The family portal: Parents, Players, and Team Parents (not staff).
    family = {
      env = merge(local.club_tables_env, { SITES_ORIGIN = local.sites_origin })
      statements = [
        local.family_limit_lock_statement,
        local.family_seen_statement,
        local.record_activity_statement,
        local.people_write_statement,
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.teams.arn, aws_dynamodb_table.uploads.arn]
        },
        {
          Effect = "Allow"
          Action = ["dynamodb:Query"]
          Resource = [
            aws_dynamodb_table.family.arn,
            aws_dynamodb_table.teams.arn,
            aws_dynamodb_table.schedule.arn,
            aws_dynamodb_table.players.arn,
            aws_dynamodb_table.locations.arn,
          ]
        },
        # Parents edit their children's details and their family's contact information.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
          Resource = [aws_dynamodb_table.players.arn, aws_dynamodb_table.families.arn]
        },
        local.families_read_statement,
        local.family_write_statement,
        local.access_blocks_read_statement,
      ]
    }

    # Families (the Parents section): admins only.
    families = {
      env = local.club_tables_env
      statements = [
        local.family_limit_lock_statement,
        local.record_activity_statement,
        local.people_write_statement,
        local.access_blocks_read_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        # Query: a parent's email heads one family (_email_taken).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.families.arn
        },
        # Children are player rows: the form adds and edits them (on the
        # club's teams), and the site refreshes (rosters).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query", "dynamodb:PutItem"]
          Resource = aws_dynamodb_table.players.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query", "dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.teams.arn
        },
        local.invoke_publish_statement,
        local.family_write_statement,
        # A family with files can't be deleted.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = "${aws_dynamodb_table.player_files.arn}/index/*"
        },
      ]
    }

    # Registration: admins manage programs and registrations; parents
    # register their children (common.caller_families). Accepting puts the
    # child on the division's team (a player row the family links).
    registrations = {
      # PAYMENT_PROVIDER: whether parents are offered Pay now.
      env = merge(local.club_tables_env, { PAYMENT_PROVIDER = var.payment_provider })
      statements = [
        local.family_limit_lock_statement,
        local.record_activity_statement,
        local.access_blocks_read_statement,
        local.families_read_statement,
        local.family_write_statement,
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:Query"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.seasons.arn, aws_dynamodb_table.teams.arn, aws_dynamodb_table.players.arn]
        },
        # The daily monthly-fee run goes through every club.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Scan"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.family.arn
        },
        {
          Effect = "Allow"
          # UpdateItem: the program's accept_rev, bumped with every accept.
          Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:UpdateItem"]
          Resource = [aws_dynamodb_table.programs.arn, aws_dynamodb_table.registrations.arn]
        },
        # Discount codes: admins and Accounting manage them; a submit counts
        # a use (conditional update in its transaction).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.discounts.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
          Resource = [aws_dynamodb_table.players.arn, aws_dynamodb_table.families.arn]
        },
        # Accepting posts the registration fee to Billing (a charge in the
        # same transaction; a move voids the old one). No DeleteItem.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query", "dynamodb:PutItem"]
          Resource = aws_dynamodb_table.ledger.arn
        },
      ]
    }

    # Team messages: members come from club data on every request; the
    # daily cleanup (below) scans clubs and deletes expired teams' rows.
    messages = {
      env     = merge(local.club_tables_env, { FILES_BUCKET = aws_s3_bucket.player_files.id, SITES_BUCKET = aws_s3_bucket.sites.id })
      timeout = 60 # reminders and scheduled announcements go through every club
      statements = [
        # Album space (common.album_bytes): listing the club's album files in
        # both buckets, nothing else.
        {
          Effect    = "Allow"
          Action    = ["s3:ListBucket"]
          Resource  = aws_s3_bucket.sites.arn
          Condition = { StringLike = { "s3:prefix" = ["uploads/*"] } }
        },
        {
          Effect    = "Allow"
          Action    = ["s3:ListBucket"]
          Resource  = aws_s3_bucket.player_files.arn
          Condition = { StringLike = { "s3:prefix" = ["files/*/teams/*"] } }
        },
        # Downloads, uploads and removals of message files go to FileLog.
        local.record_activity_statement,
        local.access_blocks_read_statement,
        local.families_read_statement,
        # UpdateItem: the club's saved send lists (send_lists).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:Scan", "dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect = "Allow"
          Action = ["dynamodb:Query"]
          Resource = [
            aws_dynamodb_table.teams.arn,
            aws_dynamodb_table.seasons.arn,
            aws_dynamodb_table.players.arn,
            aws_dynamodb_table.access_blocks.arn,
            aws_dynamodb_table.ledger.arn,
            # Reminders of games, practices and events (reminders.py).
            aws_dynamodb_table.schedule.arn,
            aws_dynamodb_table.locations.arn,
          ]
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem"]
          Resource = aws_dynamodb_table.messages.arn
        },
        # Send email/text (outbox.py): rows, and the due index the sweep reads.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"]
          Resource = [aws_dynamodb_table.outbox.arn, "${aws_dynamodb_table.outbox.arn}/index/due"]
        },
        # Players + Coaches files: presigned upload and download, a check
        # that the upload arrived, and deleting every version (removed
        # messages, expired teams, abandoned uploads). Only under teams/.
        {
          Effect   = "Allow"
          Action   = ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion", "s3:DeleteObjectVersion"]
          Resource = "${aws_s3_bucket.player_files.arn}/files/*/teams/*"
        },
        {
          Effect   = "Allow"
          Action   = ["s3:ListBucketVersions"]
          Resource = aws_s3_bucket.player_files.arn
        },
      ]
    }

    # Billing: admins and Accounting keep each family's ledger; parents read
    # their own statement (common.caller_families) and pay online through
    # PAYMENT_PROVIDER (a mock in test mode until Stripe).
    # Tasks: what needs action (family approvals, registrations to review,
    # waitlist spots, overdue balances, refunds), worked out on every read.
    # Read-only.
    # Email and text choices (ContactPrefs): parents' My Family settings,
    # unsubscribe links (public route), STOP/HELP from the SMS provider.
    contacts = {
      env = local.club_tables_env
      statements = [
        local.access_blocks_read_statement,
        local.families_read_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.players.arn]
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.family.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"]
          Resource = aws_dynamodb_table.contact_prefs.arn
        },
      ]
    }
    # The audit log, read-only, for admins (Activity).
    audit = {
      env = local.club_tables_env
      statements = [{
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.audit.arn
      }]
    }
    tasks = {
      env = local.club_tables_env
      statements = [
        local.families_read_statement,
        {
          Effect = "Allow"
          Action = ["dynamodb:GetItem", "dynamodb:Query"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.players.arn, aws_dynamodb_table.programs.arn,
            aws_dynamodb_table.registrations.arn, aws_dynamodb_table.ledger.arn, aws_dynamodb_table.teams.arn,
          aws_dynamodb_table.sponsors.arn]
        },
      ]
    }
    billing = {
      env = merge(local.club_tables_env, { PAYMENT_PROVIDER = var.payment_provider })
      statements = [
        local.access_blocks_read_statement,
        local.families_read_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:Query"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.teams.arn, aws_dynamodb_table.players.arn]
        },
        # Paying a registration when submitting it (fee + donation).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.programs.arn, aws_dynamodb_table.registrations.arn]
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.family.arn
        },
        # A paid sponsorship writes the buyer's Sponsors row and Family index
        # row with the payment (one transaction).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:PutItem"]
          Resource = [aws_dynamodb_table.sponsors.arn, aws_dynamodb_table.family.arn]
        },
        # No DeleteItem: entries are voided, never deleted.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:BatchWriteItem"]
          Resource = aws_dynamodb_table.ledger.arn
        },
        # Checkouts: opened, then paid (with the ledger entry, one
        # transaction), expired or canceled. Listed for the declined and
        # stopped ones Billing shows. No DeleteItem.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.payments.arn
        },
        # Parents' carts; staff list them.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"]
          Resource = aws_dynamodb_table.carts.arn
        },
        # Recurring bills; the daily run goes through every club and keeps
        # billing_settings (overdue reminders) on the club.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.bill_schedules.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Scan", "dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        # Discount codes on bills (a credit; the use counts conditionally).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.discounts.arn
        },
      ]
    }

    # Volunteer sign-up sheets: Team Parents and admins manage a team's
    # sheets, its parents take spots; who's who comes from club data.
    signups = {
      env = local.club_tables_env
      statements = [
        local.access_blocks_read_statement,
        local.families_read_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.locations.arn, aws_dynamodb_table.schedule.arn]
        },
        # The daily reminders go through every club.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Scan"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect = "Allow"
          Action = ["dynamodb:Query"]
          Resource = [
            aws_dynamodb_table.teams.arn,
            aws_dynamodb_table.players.arn,
            aws_dynamodb_table.locations.arn,
            aws_dynamodb_table.schedule.arn,
          ]
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.signups.arn
        },
      ]
    }

    # Local-dev impersonation: the user pool's custom auth triggers
    # (cognito.tf). No routes; Cognito invokes it.
    impersonate = {
      env = {
        IMPERSONATION_SECRET_PARAM = aws_ssm_parameter.impersonation_secret.name
      }
      statements = [
        {
          Effect   = "Allow"
          Action   = ["ssm:GetParameter"]
          Resource = aws_ssm_parameter.impersonation_secret.arn
        },
      ]
    }

    # Sign-in with Google, Microsoft or Amazon (signin.tf).
    signin = {
      timeout = 15
      env = {
        SIGNIN_PROVIDERS_PARAM = aws_ssm_parameter.signin_providers.name
        SESSION_SECRET_PARAM   = aws_ssm_parameter.session_secret.name
        SIGNIN_ORIGINS         = "${local.app_origin},${local.local_dev_origin}"
      }
      statements = [
        {
          Effect   = "Allow"
          Action   = ["ssm:GetParameter"]
          Resource = [aws_ssm_parameter.signin_providers.arn, aws_ssm_parameter.session_secret.arn]
        },
      ]
    }

    # Private player files. The only function that can read the bucket.
    files = {
      env = merge(local.club_tables_env, {
        FILES_BUCKET = aws_s3_bucket.player_files.id
      })
      statements = [
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.teams.arn, aws_dynamodb_table.players.arn]
        },
        # A person's files are on any of their player rows (People).
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.players.arn
        },
        # Parents' access comes from their families (common.caller_families).
        local.families_read_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.family.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
          Resource = aws_dynamodb_table.player_files.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = ["${aws_dynamodb_table.player_files.arn}/index/*", "${aws_dynamodb_table.file_log.arn}/index/*"]
        },
        local.access_blocks_read_statement,
        # The log is append-only: no UpdateItem or DeleteItem.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:PutItem"]
          Resource = aws_dynamodb_table.file_log.arn
        },
        # Presigned POST (upload), GET (download, any version), HEAD (confirm),
        # and delete (a delete marker; versions stay).
        {
          Effect   = "Allow"
          Action   = ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion", "s3:DeleteObject"]
          Resource = "${aws_s3_bucket.player_files.arn}/files/*"
        },
        # Retention (daily `purge_files`): erase every version of a file
        # deleted longer than the club keeps them (Club Info).
        {
          Effect   = "Allow"
          Action   = ["s3:DeleteObjectVersion"]
          Resource = "${aws_s3_bucket.player_files.arn}/files/*"
        },
        {
          Effect    = "Allow"
          Action    = ["s3:ListBucketVersions"]
          Resource  = aws_s3_bucket.player_files.arn
          Condition = { StringLike = { "s3:prefix" = ["files/*"] } }
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Scan"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.player_files.arn
        },
      ]
    }

    locations = {
      env = local.club_tables_env
      statements = [
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.locations.arn
        },
        # A location used on the schedule can't be deleted.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.schedule.arn
        },
      ]
    }

    albums = {
      env = merge(local.club_tables_env, {
        SITES_BUCKET          = aws_s3_bucket.sites.id
        SITES_ORIGIN          = local.sites_origin
        MEDIACONVERT_ROLE_ARN = aws_iam_role.mediaconvert.arn
      })
      statements = [
        local.invoke_publish_statement,
        # Saving an album starts a MediaConvert job per new video.
        {
          Effect   = "Allow"
          Action   = ["mediaconvert:CreateJob"]
          Resource = "*"
        },
        {
          Effect   = "Allow"
          Action   = ["iam:PassRole"]
          Resource = aws_iam_role.mediaconvert.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.albums.arn
        },
        # An album that news or the schedule links to can't be deleted.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = [aws_dynamodb_table.news.arn, aws_dynamodb_table.schedule.arn]
        },
      ]
    }

    # No routes: the media_converted EventBridge rule invokes it.
    media = {
      env = merge(local.club_tables_env, {
        SITES_BUCKET = aws_s3_bucket.sites.id
        SITES_ORIGIN = local.sites_origin
      })
      statements = [
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"]
          Resource = aws_dynamodb_table.albums.arn
        },
        {
          # Deletes a converted video's original.
          Effect   = "Allow"
          Action   = ["s3:DeleteObject"]
          Resource = "${aws_s3_bucket.sites.arn}/uploads/*"
        },
      ]
    }

    # Public uploads per club (uploads/<site_id>/<category>/), catalogued in
    # Uploads. No cleanup yet (a separate task).
    uploads = {
      env = merge(local.club_tables_env, {
        SITES_BUCKET = aws_s3_bucket.sites.id
        SITES_ORIGIN = local.sites_origin
        FILES_BUCKET = aws_s3_bucket.player_files.id
      })
      statements = [
        # Album space (common.album_bytes): listing the club's album files in
        # both buckets, nothing else.
        {
          Effect    = "Allow"
          Action    = ["s3:ListBucket"]
          Resource  = aws_s3_bucket.sites.arn
          Condition = { StringLike = { "s3:prefix" = ["uploads/*"] } }
        },
        {
          Effect    = "Allow"
          Action    = ["s3:ListBucket"]
          Resource  = aws_s3_bucket.player_files.arn
          Condition = { StringLike = { "s3:prefix" = ["files/*/teams/*"] } }
        },
        local.access_blocks_read_statement,
        local.families_read_statement,
        # Album space album by album (common.album_catalog): album titles,
        # team names, team albums' titles.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = [aws_dynamodb_table.albums.arn, aws_dynamodb_table.teams.arn, aws_dynamodb_table.messages.arn]
        },
        {
          Effect   = "Allow"
          Action   = ["s3:PutObject"]
          Resource = "${aws_s3_bucket.sites.arn}/uploads/*"
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.uploads.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.family.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.players.arn, aws_dynamodb_table.sponsors.arn]
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.staff.arn
        },
      ]
    }
  }
}

# Where a function's own .py files are, when not backend/functions/<key>: the
# refactor's component folders (platform-admin/architecture.md), each with
# common/backend beside it. A file name in two of them fails the plan
# ("duplicate object key"), so one can't silently replace another.
# Team Manager's Lambdas come whole from their sub-part's folder, for every
# part team-manager/copies.json marks "switched" (team-manager/architecture.md).
locals {
  team_manager = jsondecode(file("${path.module}/../team-manager/copies.json"))
  function_sources = merge(
    {
      platform     = ["platform-admin/backend", "common/backend"]
      club_manager = ["club-manager/backend", "common/backend"]
    },
    [for part, spec in local.team_manager.parts : {
      for name in spec.backend : name => ["team-manager/${part}/backend/${name}"]
    } if spec.switched]...
  )
}

# Each zip holds the function's .py files plus backend/common's, side by side
# (handlers import `common`). Names in backend/common must not be reused in a
# function's folder.
data "archive_file" "function_zip" {
  for_each    = local.functions
  type        = "zip"
  output_path = "${path.module}/build/${each.key}.zip"

  dynamic "source" {
    for_each = merge(
      { for f in fileset("${path.module}/../backend/common", "*.py") : f => "${path.module}/../backend/common/${f}" },
      { for pair in flatten([
        for dir in lookup(local.function_sources, each.key, ["backend/functions/${each.key}"]) : [
          for f in fileset("${path.module}/../${dir}", "*.py") : { name = f, path = "${path.module}/../${dir}/${f}" }
        ]
      ]) : pair.name => pair.path },
    )
    content {
      content  = file(source.value)
      filename = source.key
    }
  }
}

resource "aws_iam_role" "function_role" {
  for_each = local.functions
  name     = "${var.project_name}-${each.key}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "function_policy" {
  for_each = local.functions
  name     = "${var.project_name}-${each.key}-policy"
  role     = aws_iam_role.function_role[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([local.logs_statement, local.staff_read_statement, local.sites_read_statement, local.audit_write_statement], local.email_statements,
      local.contact_rules_statements,
    each.value.statements)
  })
}

resource "aws_lambda_function" "function" {
  for_each = local.functions

  function_name    = "${var.project_name}-${each.key}"
  role             = aws_iam_role.function_role[each.key].arn
  handler          = "handler.handler"
  runtime          = "python3.12"
  filename         = data.archive_file.function_zip[each.key].output_path
  source_code_hash = data.archive_file.function_zip[each.key].output_base64sha256
  timeout          = lookup(each.value, "timeout", 10)
  memory_size      = 256

  environment {
    variables = each.value.env
  }
}

# Check hourly so each club rolls over in its own time zone.
# Only changed clubs republish.
resource "aws_cloudwatch_event_rule" "nightly_refresh" {
  name                = "${var.project_name}-nightly-refresh"
  schedule_expression = "cron(10 * * * ? *)"
}

resource "aws_cloudwatch_event_target" "nightly_refresh" {
  rule  = aws_cloudwatch_event_rule.nightly_refresh.name
  arn   = aws_lambda_function.function["publish"].arn
  input = jsonencode({ nightly = true })
}

resource "aws_lambda_permission" "nightly_refresh" {
  statement_id  = "AllowNightlyRefresh"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["publish"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.nightly_refresh.arn
}

# Daily: delete messages of teams whose season ended 90+ days ago.
resource "aws_cloudwatch_event_rule" "messages_cleanup" {
  name                = "${var.project_name}-messages-cleanup"
  schedule_expression = "cron(30 9 * * ? *)"
}

resource "aws_cloudwatch_event_target" "messages_cleanup" {
  rule  = aws_cloudwatch_event_rule.messages_cleanup.name
  arn   = aws_lambda_function.function["messages"].arn
  input = jsonencode({ cleanup = true })
}

resource "aws_lambda_permission" "messages_cleanup" {
  statement_id  = "AllowMessagesCleanup"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["messages"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.messages_cleanup.arn
}

# Daily: recurring bills and overdue reminders (billing Lambda).
resource "aws_cloudwatch_event_rule" "billing_daily" {
  name                = "${var.project_name}-billing-daily"
  schedule_expression = "cron(30 14 * * ? *)"
}

resource "aws_cloudwatch_event_target" "billing_daily" {
  rule  = aws_cloudwatch_event_rule.billing_daily.name
  arn   = aws_lambda_function.function["billing"].arn
  input = jsonencode({ billing_daily = true })
}

resource "aws_lambda_permission" "billing_daily" {
  statement_id  = "AllowBillingDaily"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["billing"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.billing_daily.arn
}

# Daily: clubs' yearly subscriptions (grace, stopped, deletion warnings,
# deletion; sites/purchases.py `daily`).
resource "aws_cloudwatch_event_rule" "subscriptions_daily" {
  name                = "${var.project_name}-subscriptions-daily"
  schedule_expression = "cron(0 15 * * ? *)"
}

resource "aws_cloudwatch_event_target" "subscriptions_daily" {
  rule  = aws_cloudwatch_event_rule.subscriptions_daily.name
  arn   = aws_lambda_function.function["sites"].arn
  input = jsonencode({ subscriptions_daily = true })
}

resource "aws_lambda_permission" "subscriptions_daily" {
  statement_id  = "AllowSubscriptionsDaily"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["sites"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.subscriptions_daily.arn
}

# Daily: erase deleted player and family files past each club's retention.
resource "aws_cloudwatch_event_rule" "files_purge" {
  name                = "${var.project_name}-files-purge"
  schedule_expression = "cron(0 11 * * ? *)"
}

resource "aws_cloudwatch_event_target" "files_purge" {
  rule  = aws_cloudwatch_event_rule.files_purge.name
  arn   = aws_lambda_function.function["files"].arn
  input = jsonencode({ purge_files = true })
}

resource "aws_lambda_permission" "files_purge" {
  statement_id  = "AllowFilesPurge"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["files"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.files_purge.arn
}

# Daily: count yesterday's club website visits from the sites distribution's
# logs (sites Lambda, visits.py). CloudFront delivers logs within the hour;
# the day before is counted again to catch late ones.
resource "aws_cloudwatch_event_rule" "visits_daily" {
  name                = "${var.project_name}-visits-daily"
  schedule_expression = "cron(30 2 * * ? *)"
}

resource "aws_cloudwatch_event_target" "visits_daily" {
  rule  = aws_cloudwatch_event_rule.visits_daily.name
  arn   = aws_lambda_function.function["sites"].arn
  input = jsonencode({ visits_daily = true })
}

resource "aws_lambda_permission" "visits_daily" {
  statement_id  = "AllowVisitsDaily"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["sites"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.visits_daily.arn
}

# Daily: remind volunteers of tomorrow's sign-ups (signups Lambda).
resource "aws_cloudwatch_event_rule" "signup_reminders" {
  name                = "${var.project_name}-signup-reminders"
  schedule_expression = "cron(0 15 * * ? *)"
}

resource "aws_cloudwatch_event_target" "signup_reminders" {
  rule  = aws_cloudwatch_event_rule.signup_reminders.name
  arn   = aws_lambda_function.function["signups"].arn
  input = jsonencode({ reminders = true })
}

resource "aws_lambda_permission" "signup_reminders" {
  statement_id  = "AllowSignupReminders"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["signups"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.signup_reminders.arn
}

# Daily: post monthly registration fees that are due (registrations Lambda).
resource "aws_cloudwatch_event_rule" "monthly_fees" {
  name                = "${var.project_name}-monthly-fees"
  schedule_expression = "cron(0 14 * * ? *)"
}

resource "aws_cloudwatch_event_target" "monthly_fees" {
  rule  = aws_cloudwatch_event_rule.monthly_fees.name
  arn   = aws_lambda_function.function["registrations"].arn
  input = jsonencode({ monthly_fees = true })
}

resource "aws_lambda_permission" "monthly_fees" {
  statement_id  = "AllowMonthlyFees"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["registrations"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.monthly_fees.arn
}

# Every minute: send scheduled emails and texts that are due (outbox.py).
resource "aws_cloudwatch_event_rule" "outbox_send" {
  name                = "${var.project_name}-outbox-send"
  schedule_expression = "rate(1 minute)"
}

resource "aws_cloudwatch_event_target" "outbox_send" {
  rule  = aws_cloudwatch_event_rule.outbox_send.name
  arn   = aws_lambda_function.function["messages"].arn
  input = jsonencode({ send_due = true })
}

resource "aws_lambda_permission" "outbox_send" {
  statement_id  = "AllowOutboxSend"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["messages"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.outbox_send.arn
}

# Every 15 minutes: reminders of upcoming games, practices and events (reminders.py).
resource "aws_cloudwatch_event_rule" "event_reminders" {
  name                = "${var.project_name}-event-reminders"
  schedule_expression = "rate(15 minutes)"
}

resource "aws_cloudwatch_event_target" "event_reminders" {
  rule  = aws_cloudwatch_event_rule.event_reminders.name
  arn   = aws_lambda_function.function["messages"].arn
  input = jsonencode({ event_reminders = true })
}

resource "aws_lambda_permission" "event_reminders" {
  statement_id  = "AllowEventReminders"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["messages"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.event_reminders.arn
}

# MediaConvert's role: reads the original video, writes the MP4 and still
# beside it.
resource "aws_iam_role" "mediaconvert" {
  name = "${var.project_name}-mediaconvert"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "mediaconvert.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "mediaconvert" {
  role = aws_iam_role.mediaconvert.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject"]
      Resource = "${aws_s3_bucket.sites.arn}/uploads/*"
    }]
  })
}

# When one of our jobs finishes or fails, the media Lambda updates the album.
resource "aws_cloudwatch_event_rule" "media_converted" {
  name = "${var.project_name}-media-converted"
  event_pattern = jsonencode({
    source        = ["aws.mediaconvert"]
    "detail-type" = ["MediaConvert Job State Change"]
    detail = {
      status       = ["COMPLETE", "ERROR"]
      userMetadata = { app = ["site-builder"] }
    }
  })
}

resource "aws_cloudwatch_event_target" "media_converted" {
  rule = aws_cloudwatch_event_rule.media_converted.name
  arn  = aws_lambda_function.function["media"].arn
}

resource "aws_lambda_permission" "media_converted" {
  statement_id  = "AllowMediaConverted"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.function["media"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.media_converted.arn
}
