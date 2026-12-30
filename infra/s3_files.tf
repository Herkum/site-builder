# Private player files: never public or on CloudFront; the files Lambda hands
# out short-lived presigned URLs after checking access.
# files/<site_id>/<player_id>/<file_id> or
# files/<site_id>/families/<family_id>/<file_id>; versioning keeps every old
# and deleted copy.

resource "aws_s3_bucket" "player_files" {
  bucket = "${var.project_name}-player-files-${local.account_id}"
}

resource "aws_s3_bucket_public_access_block" "player_files" {
  bucket                  = aws_s3_bucket.player_files.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "player_files" {
  bucket = aws_s3_bucket.player_files.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_versioning" "player_files" {
  bucket = aws_s3_bucket.player_files.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "player_files" {
  bucket = aws_s3_bucket.player_files.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Admins' browsers upload straight to S3 with a presigned POST. Downloads
# are plain navigations to a presigned GET, which need no CORS.
resource "aws_s3_bucket_cors_configuration" "player_files" {
  bucket = aws_s3_bucket.player_files.id

  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = [local.app_origin, local.local_dev_origin]
    allowed_headers = ["*"]
    max_age_seconds = 3000
  }
}

# TLS only.
resource "aws_s3_bucket_policy" "player_files" {
  bucket     = aws_s3_bucket.player_files.id
  depends_on = [aws_s3_bucket_public_access_block.player_files]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.player_files.arn, "${aws_s3_bucket.player_files.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# Uploads that were started but never confirmed leave no multipart debris.
# Old versions and deleted files: the files Lambda's daily purge erases them
# after FILE_KEEP_DAYS (30, constants.py) and updates their rows; this rule
# expires anything left (team album and message files too) a day later, and
# the delete markers left with nothing under them.
resource "aws_s3_bucket_lifecycle_configuration" "player_files" {
  bucket     = aws_s3_bucket.player_files.id
  depends_on = [aws_s3_bucket_versioning.player_files]

  rule {
    id     = "abort-incomplete-uploads"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  rule {
    id     = "old-versions-one-month"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 31
    }
    expiration {
      expired_object_delete_marker = true
    }
  }
}
