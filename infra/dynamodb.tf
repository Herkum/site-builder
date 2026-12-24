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

# Club staff and their roles, keyed by verified email (so people can be added
# before they have an account). by_email lists a person's clubs.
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

# Each club's pages as of its last manual Publish; automatic updates render
# from these, so drafts never go live without Publish.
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

# Family access index: one row per (email, club, grant), written by the
# players, teams, and families Lambdas. `link` is
# "<site_id>#player#<player_id>", "<site_id>#team_parent#<team_id>", or
# "<site_id>#family#<family_id>" (a family's parent and sign-in contacts).
# Team flags never grant a role. Recheck active family and roster links.
# by_site cleans up deleted clubs.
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

# Families (the Parents section): a household's parent, contacts, and
# children (linked to player rows or not), sign-in switch and end date.
# Admins edit them; parents change phone numbers.
resource "aws_dynamodb_table" "families" {
  name         = "${var.project_name}-Families"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "family_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "family_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Registration programs (season offerings with divisions, fees, and
# capacities) and registrations (one child in one division; status, fee,
# paid). The registrations Lambda; admins and parents.
resource "aws_dynamodb_table" "programs" {
  name         = "${var.project_name}-Programs"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "program_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "program_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "registrations" {
  name         = "${var.project_name}-Registrations"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "registration_id"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "registration_id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Team messages (the messages Lambda; docs/architecture.md, Messages): one
# table, msg_key m#<team>#<channel>#<message_id> (messages),
# t#<team>#<channel> (one-to-one conversations), r#<email>#<team>#<channel>
# (read markers). Deleted 90 days after the team's season ends (daily
# cleanup in lambda.tf).
resource "aws_dynamodb_table" "messages" {
  name         = "${var.project_name}-Messages"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "site_id"
  range_key    = "msg_key"

  attribute {
    name = "site_id"
    type = "S"
  }

  attribute {
    name = "msg_key"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# Player and family file records (names, current version, history); files
# are in s3_files.tf. by_player / by_family list an owner's files (a row has
# one of player_id, family_id).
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

  attribute {
    name = "family_id"
    type = "S"
  }

  global_secondary_index {
    name            = "by_family"
    hash_key        = "family_id"
    range_key       = "file_id"
    projection_type = "ALL"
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

# Player file log: append-only (the files Lambda can only add rows). `log_id`
# is "<ISO time, microseconds>#<uuid>" so rows sort by time. Removed only with
# the club.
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

  attribute {
    name = "family_id"
    type = "S"
  }

  global_secondary_index {
    name            = "by_family"
    hash_key        = "family_id"
    range_key       = "log_id"
    projection_type = "ALL"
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

# Emails whose club access an admin disabled, checked before any family role.
# Staff are disabled on their Staff row.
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
