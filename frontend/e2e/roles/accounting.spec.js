// Accounting (docs/workflows/accounting.md).
import { test, expect, homeToolLabels, shows } from "../fixtures.js";
import { PEOPLE, api, must } from "../support.js";

test.describe("Accounting", () => {
  test("01-02 Home: Registration and Billing", async ({ as, page }) => {
    await as("accounting");
    expect(await homeToolLabels(page)).toEqual(["Billing", "Messages", "Registration"]);
  });

  test("05 reads programs and registrations", async ({ as, open, page }) => {
    await as("accounting");
    await open("accounting", "registration");
    await shows(page, "E2E Spring");
  });

  test("07-10 Billing: families and what they owe", async ({ as, open, page, club }) => {
    test.skip(!club.billed, "the setup couldn't bill the family");
    await as("accounting");
    await open("accounting", "billing");
    await page.getByRole("tab", { name: /Families/ }).click();
    await shows(page, "Lee");
  });

  test("03 can't set fees; 06 decides registrations", async ({ club }) => {
    const path = `/sites/${club.siteId}`;
    const program = (await must(PEOPLE.admin, "GET", path)).programs.find((p) => p.program_id === club.programId);
    expect((await api(PEOPLE.accounting, "PUT", `${path}/programs/${club.programId}`, { ...program, fee_cents: 100 })).status).toBe(403);
    const made = await api(PEOPLE.parent, "POST", `${path}/family/registrations`, {
      program_id: club.programId, division_id: program.divisions[0].division_id, player_id: club.players.sam,
    });
    expect([200, 201]).toContain(made.status);
    const decided = await api(PEOPLE.accounting, "PUT", `${path}/registrations/${made.body.registration_id}`, { status: "waitlisted" });
    expect(decided.status).toBe(200);
    expect(decided.body.status).toBe("waitlisted");
  });
});
