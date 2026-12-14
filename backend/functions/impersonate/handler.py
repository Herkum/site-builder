import hmac
import os

import boto3

ssm = boto3.client("ssm", region_name=os.environ["AWS_REGION"])
SECRET_PARAM = os.environ["IMPERSONATION_SECRET_PARAM"]

# Local-dev impersonation (frontend/CLAUDE.md, "Impersonation"): Cognito's custom auth
# flow, used only by the Vite dev server's /__dev/ helper. It signs in as an
# existing account without its password, so the one challenge is a secret
# that only holders of the AWS account can read (an SSM SecureString; the
# dev server reads it with the developer's AWS login). One wrong answer
# fails the sign-in. The Hosted UI never uses this flow.
#
# This one function is the user pool's Define, Create, and Verify auth
# challenge trigger; triggerSource says which.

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
