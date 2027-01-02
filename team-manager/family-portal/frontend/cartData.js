// COPY of frontend/src/components/cartData.js (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { api, changeCart, pullCart, refreshCart, workspaceHref } from "../../../frontend/src/common.js";
import { useEffect, useState } from "react";

// A parent's cart: registrations to pay for and store items, in one
// payment. On its own screen (CartSection) and beside the store.
export const cartHref = (siteId) => workspaceHref(siteId, "parent", "cart");

// What the cart is checked against: the family's registrations and the store.
export function useCartData(siteId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [gone, setGone] = useState([]);
  useEffect(() => {
    Promise.all([api.getMyRegistrations(siteId), api.getGiveInfo(siteId), pullCart(siteId)]).then(([family, info]) => {
      const payable = family.registrations.filter((r) => r.pay_now && r.fee_cents > 0);
      changeCart(siteId, (cart) => {
        const now = refreshCart(cart, payable.map((r) => r.registration_id), info.store);
        setGone(now.gone);
        return now.cart;
      });
      setData({ info, payable, programs: Object.fromEntries(family.programs.map((p) => [p.program_id, p])) });
    }, (e) => setError(e.message));
  }, [siteId]);
  return { data, error, gone };
}
