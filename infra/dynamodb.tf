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
