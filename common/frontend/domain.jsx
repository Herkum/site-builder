// Who owns a domain we register (My Clubs' add-ons, Club Info › Web address).
// COPY of frontend/src/components/ManagedClub.jsx (DomainOwner),
// the app uses this one since 2027-01-01; the original stays until Club
// Manager's step 6: change both; tests/drift.test.js compares them.
import { useState } from "react";
import { FieldList } from "../../frontend/src/components/ui.js";
import { OWNER_FIELDS } from "../../frontend/src/components/clubInfoFields.js";

// Who owns a domain we register (Add-Ons, Club Info › Web address): the club's
// organization, with Club Info's email (the registrar's confirmation goes
// there), phone and address (domain_buy.owner). The address is asked only if
// Club Info's can't be split into parts.
export function DomainOwner({ name, info, address, onAddress }) {
  const [ask] = useState(() => !(address.address && address.city && address.state && address.zip));
  return (
    <>
      <dl className="domain-owner small">
        <dt>Owner</dt><dd>{name || "The club's organization"}</dd>
        <dt>Confirmation email</dt><dd>{info.email || <span className="error-text">Not set in Club Info</span>}</dd>
        <dt>Phone</dt><dd>{info.phone || <span className="error-text">Not set in Club Info</span>}</dd>
        {ask ? null : <><dt>Address</dt><dd>{[address.address, address.city, `${address.state} ${address.zip}`].join(", ")}</dd></>}
      </dl>
      {ask ? <FieldList fields={OWNER_FIELDS} values={address} onChange={onAddress} /> : null}
    </>
  );
}
