# Every table holds user-authored content with no other copy, so all of them
# keep point-in-time recovery on.

# One item per club. Who can manage it lives in Staff, not here.
resource "aws_dynamodb_table" "sites" {
  name         = "${var.project_name}-Sites"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "pages" {
  name         = "${var.project_name}-Pages"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "page_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "page_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Claims each site's globally unique published address via a conditional
# put (see the sites Lambda's _create_site).
resource "aws_dynamodb_table" "slugs" {
  name         = "${var.project_name}-Slugs"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "slug"

  attribute {
    name = "slug"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Club staff: who can manage each club, and their role (admin | coach).
# Keyed by verified email rather than Cognito sub so someone can be added
# before they have an account. by_email lists a person's clubs.
resource "aws_dynamodb_table" "staff" {
  name         = "${var.project_name}-Staff"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "email"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "email"
    type = "S"
  }

  global_secondary_index {
    name            = "by_email"
    hash_key        = "email"
    range_key       = "site_id"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "seasons" {
  name         = "${var.project_name}-Seasons"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "season_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "season_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "teams" {
  name         = "${var.project_name}-Teams"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "team_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "team_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "news" {
  name         = "${var.project_name}-News"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "post_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "post_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "schedule" {
  name         = "${var.project_name}-Schedule"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "game_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "game_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# A copy of each club's pages as of its last manual Publish. Automatic
# updates (club data saves, nightly) render from these, so draft page
# edits never go live without Publish.
resource "aws_dynamodb_table" "published_pages" {
  name         = "${var.project_name}-PublishedPages"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "page_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "page_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "players" {
  name         = "${var.project_name}-Players"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "player_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "player_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "locations" {
  name         = "${var.project_name}-Locations"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "location_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "location_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "albums" {
  name         = "${var.project_name}-Albums"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "album_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "album_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Family access index: one row per (verified email, club, what it grants),
# written by the players and teams Lambdas whenever a guardian, player, or
# team parent email changes. `link` is "<site_id>#parent|player#<player_id>"
# or "<site_id>#team_parent#<team_id>". It only finds a person's clubs: every
# Lambda re-checks the player or team row before granting anything, so a
# stale row grants nothing. by_site cleans up when a club is deleted.
resource "aws_dynamodb_table" "family" {
  name         = "${var.project_name}-Family"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "email"
  range_key    = "link"

  attribute {
    name = "email"
    type = "S"
  }

  attribute {
    name = "link"
    type = "S"
  }

  attribute {
    name = "site_id"
    type = "S"
  }

  global_secondary_index {
    name            = "by_site"
    hash_key        = "site_id"
    range_key       = "link"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Private player files (contracts, forms). The files themselves are in the
# player-files bucket (s3_files.tf); this holds their names, current
# version, and version history. by_player lists one player's files.
resource "aws_dynamodb_table" "player_files" {
  name         = "${var.project_name}-PlayerFiles"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "file_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "file_id"
    type = "S"
  }

  attribute {
    name = "player_id"
    type = "S"
  }

  global_secondary_index {
    name            = "by_player"
    hash_key        = "player_id"
    range_key       = "file_id"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Every add, replace, delete, and download of a player file. Append-only:
# the files Lambda can only add rows (no update or delete), so the log
# can't be edited from the app. `log_id` is "<ISO time, microseconds>#<uuid>", so rows
# sort by time. Only deleting the club removes them.
resource "aws_dynamodb_table" "file_log" {
  name         = "${var.project_name}-FileLog"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "log_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "log_id"
    type = "S"
  }

  attribute {
    name = "player_id"
    type = "S"
  }

  global_secondary_index {
    name            = "by_player"
    hash_key        = "player_id"
    range_key       = "log_id"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Emails whose access to a club an admin disabled (Edit Access): checked by
# the family, files, schedule, and sites Lambdas for family roles. Staff are
# disabled on their Staff row (`disabled`), which every Lambda already reads.
resource "aws_dynamodb_table" "access_blocks" {
  name         = "${var.project_name}-AccessBlocks"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "email"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "email"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Sponsors (as basketball-website's): name, kind, website, tier, logo, order.
# The club's tier names are the site's `sponsor_tiers`.
resource "aws_dynamodb_table" "sponsors" {
  name         = "${var.project_name}-Sponsors"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "sponsor_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "sponsor_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}
