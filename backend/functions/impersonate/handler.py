import hmac
import os

import boto3

ssm = boto3.client("ssm", region_name=os.environ["AWS_REGION"])
SECRET_PARAM = os.environ["IMPERSONATION_SECRET_PARAM"]

# Local-dev impersonation (frontend/CLAUDE.md): the pool's
# Define/Create/Verify auth challenge trigger (triggerSource says which), used
# only by the dev server. Its one challenge is an SSM secret only AWS account
# holders can read; one wrong answer fails. The Hosted UI never uses it.

_secret = None


def _impersonation_secret():
    global _secret
    if _secret is None:
        _secret = ssm.get_parameter(Name=SECRET_PARAM, WithDecryption=True)["Parameter"]["Value"]
    return _secret


def handler(event, context):
    source = event.get("triggerSource")
    request, response = event.get("request") or {}, event.setdefault("response", {})

    if source == "DefineAuthChallenge_Authentication":
        session = request.get("session") or []
        if request.get("userNotFound"):
            response.update(issueTokens=False, failAuthentication=True)
        elif not session:
            response.update(challengeName="CUSTOM_CHALLENGE", issueTokens=False, failAuthentication=False)
        elif len(session) == 1 and session[0].get("challengeName") == "CUSTOM_CHALLENGE" and session[0].get("challengeResult") is True:
            response.update(issueTokens=True, failAuthentication=False)
        else:
            response.update(issueTokens=False, failAuthentication=True)

    elif source == "CreateAuthChallenge_Authentication":
        # Cognito refuses a challenge with empty parameters; these say only
        # what kind it is (the secret is checked in Verify, never sent).
        kind = {"challenge": "impersonate"}
        response.update(publicChallengeParameters=kind, privateChallengeParameters=kind, challengeMetadata="IMPERSONATE")

    elif source == "VerifyAuthChallengeResponse_Authentication":
        answer = str(request.get("challengeAnswer") or "")
        response["answerCorrect"] = bool(answer) and hmac.compare_digest(answer.encode(), _impersonation_secret().encode())

    return event
