# Alternate Contact

![Alternate Contact workflow](alternate-contact.svg)

The original parent or an Admin can add up to three alternate contacts
per family. Only one can be designated as a spouse. A contact with
`can_sign_in` uses the Parent workspace and can edit only their own details.

The original parent manages contacts without sign-in access. Those
contacts can still receive updates by email or text if they opt in.

## Workflow

1. The original parent adds you with an email (or the club does, with
   "can sign in"), and picks your **relationship** to the family.
2. Invite email: "You've been added".
3. Sign in with that email.
4. See the **family and its children** (read-only).
5. **Schedule and team messages** for the children's teams.
6. The family's **statement** and paying online, if your relationship is
   **Spouse, Mother or Father**; otherwise Home has no Billing or Cart.
7. Your **name, phone, contact email** (your relationship is the original
   parent's to set).
8. **Hide your contact** from other parents.
9. Your **email, text and reminder choices**.
10. **Remove yourself** from the family (ends only your access to it).

## Can see (read-only)

- The children's profiles (My Family)
- The family's other contacts (My Family)
- Teammates' public details (Players)
- Schedule, Announcements, volunteer sign-ups (Home)
- The family's statement, as a Spouse, Mother or Father (Billing)

## Can't

- **Files**: family and player files are the original parent's (no
  seeing, downloading or adding them).
- Change your own relationship; edit the children, other contacts, or add
  people; approve a child's sign-in.

## Built 2026-12-27

- **Relationship is a pick list** (Spouse, Mother, Father, Grandparent,
  Guardian, Other; an older free-text value stays until changed), set by
  the original parent for every contact (`RELATIONSHIPS` in `constants.py`,
  `clean_relationship` in `common.py`).
- **The statement only for a Spouse, Mother or Father**
  (`sees_statement`); **no files** for alternate contacts (`sees_files`);
  **one Spouse** at most (`MAX_SPOUSES`).

## Related guides

- [Access and permissions](../access.md)
