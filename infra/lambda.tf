locals {
  logs_statement = {
    Effect   = "Allow"
    Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
    Resource = "arn:aws:logs:${var.aws_region}:${local.account_id}:*"
  }

  # One function per resource, each packaged independently from
  # backend/functions/<key>/. `statements` are added to the function's role
  # on top of CloudWatch Logs.
  # Every function checks the caller's row in Staff before touching a club.
  staff_read_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query"]
    Resource = [aws_dynamodb_table.staff.arn, "${aws_dynamodb_table.staff.arn}/index/*"]
  }

  # Built from the name rather than aws_lambda_function.function["publish"]
  # because the functions that invoke it are in the same for_each (a
  # reference would be a cycle).
  publish_function_name = "${var.project_name}-publish"
  publish_function_arn  = "arn:aws:lambda:${var.aws_region}:${local.account_id}:function:${local.publish_function_name}"

  # Club data saves ask the publish Lambda to refresh the live site.
  invoke_publish_statement = {
    Effect   = "Allow"
    Action   = ["lambda:InvokeFunction"]
    Resource = local.publish_function_arn
  }

  club_tables_env = {
    SITES_TABLE_NAME           = aws_dynamodb_table.sites.name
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
    PLAYER_FILES_TABLE_NAME    = aws_dynamodb_table.player_files.name
    FILE_LOG_TABLE_NAME        = aws_dynamodb_table.file_log.name
    ACCESS_BLOCKS_TABLE_NAME   = aws_dynamodb_table.access_blocks.name
    PUBLISH_FUNCTION_NAME      = local.publish_function_name
  }

  # Family roles are refused for emails an admin disabled (Edit Access).
  access_blocks_read_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem"]
    Resource = aws_dynamodb_table.access_blocks.arn
  }

  # Players and teams keep the Family index in step with their emails.
  family_write_statement = {
    Effect   = "Allow"
    Action   = ["dynamodb:PutItem", "dynamodb:DeleteItem"]
    Resource = aws_dynamodb_table.family.arn
  }

  # One function per resource, each packaged independently from
  # backend/functions/<key>/. `statements` are added to the function's role
  # on top of CloudWatch Logs and the Staff read above.
  functions = {
    sites = {
      env = merge(local.club_tables_env, {
        SLUGS_TABLE_NAME = aws_dynamodb_table.slugs.name
        SITES_BUCKET     = aws_s3_bucket.sites.id
        FILES_BUCKET     = aws_s3_bucket.player_files.id
      })
      statements = [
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
            aws_dynamodb_table.locations.arn,
            aws_dynamodb_table.albums.arn,
            aws_dynamodb_table.sponsors.arn,
            aws_dynamodb_table.family.arn,
            "${aws_dynamodb_table.family.arn}/index/*",
            aws_dynamodb_table.player_files.arn,
            aws_dynamodb_table.file_log.arn,
            aws_dynamodb_table.access_blocks.arn,
          ]
        },
        # Club edits (Club Info, Website Style) are conditional updates of
        # the site row, so a stale editor can't overwrite a newer save.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.sites.arn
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
          Action   = ["dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query"]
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
      env = local.club_tables_env
      statements = [
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.seasons.arn]
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.teams.arn
        },
        # A team with games or players can't be deleted.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = [aws_dynamodb_table.schedule.arn, aws_dynamodb_table.players.arn]
        },
        local.family_write_statement,
      ]
    }

    schedule = {
      env = local.club_tables_env
      statements = [
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.teams.arn, aws_dynamodb_table.locations.arn, aws_dynamodb_table.albums.arn]
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.schedule.arn
        },
        # Team Parents (not staff) get in through a team that lists them.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:Query"]
          Resource = aws_dynamodb_table.teams.arn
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
      ]
    }

    # Sponsors and the club's sponsor tiers (admins, content editors).
    sponsors = {
      env = local.club_tables_env
      statements = [
        local.invoke_publish_statement,
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
          Resource = aws_dynamodb_table.sites.arn
        },
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
          Resource = aws_dynamodb_table.sponsors.arn
        },
      ]
    }

    # The family portal: Parents, Players, and Team Parents (not staff).
    family = {
      env = local.club_tables_env
      statements = [
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem"]
          Resource = [aws_dynamodb_table.sites.arn, aws_dynamodb_table.teams.arn]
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
        # Parents edit their family's contacts.
        {
          Effect   = "Allow"
          Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
          Resource = aws_dynamodb_table.players.arn
        },
        local.family_write_statement,
        local.access_blocks_read_statement,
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

    # Not an API function: the media_converted EventBridge rule invokes it
    # when a MediaConvert job ends (it gets an unused API integration like
    # every function here, but no routes).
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

    uploads = {
      env = {
        SITES_BUCKET = aws_s3_bucket.sites.id
        SITES_ORIGIN = local.sites_origin
      }
      statements = [
        {
          Effect   = "Allow"
          Action   = ["s3:PutObject"]
          Resource = "${aws_s3_bucket.sites.arn}/uploads/*"
        },
      ]
    }
  }
}

data "archive_file" "function_zip" {
  for_each    = local.functions
  type        = "zip"
  source_dir  = "${path.module}/../backend/functions/${each.key}"
  output_path = "${path.module}/build/${each.key}.zip"
  excludes    = ["__pycache__"]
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
    Version   = "2012-10-17"
    Statement = concat([local.logs_statement, local.staff_read_statement], each.value.statements)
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

# Nightly check: news and event windows and upcoming games roll over with
# the date, not with a save. 00:10 UTC, just after the publish Lambda's
# "today" (UTC) changes. The Lambda republishes only clubs whose shown
# data changed.
resource "aws_cloudwatch_event_rule" "nightly_refresh" {
  name                = "${var.project_name}-nightly-refresh"
  schedule_expression = "cron(10 0 * * ? *)"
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

# Video conversion (album videos to H.264 MP4; see the albums Lambda).
# MediaConvert runs jobs as this role: it reads the uploaded original and
# writes the MP4 and still frame beside it.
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
