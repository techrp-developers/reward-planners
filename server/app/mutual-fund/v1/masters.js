/**
 * Code lists for the account-opening form (what each NSE code means).
 *
 * NSE's API spec says "refer to the tax status / occupation / state sheet" but those sheets are
 * a separate workbook that is not part of the spec PDF, so this file holds ONLY what has been
 * confirmed:
 *   verified: true   confirmed on NSE UAT (the Client Desk page, NSE's own validation messages,
 *                    or a report) or stated outright in the API spec.
 *   verified: false  the code is accepted by our validator but its meaning is not confirmed,
 *                    so `label` is null. Never guess a label: a wrong occupation or relationship
 *                    code becomes a compliance error on a real investor's record.
 * A group with `complete: false` is missing codes. The form must not go live until NSE's code
 * master workbook has been added here (ask NSE support for "UCC / FATCA code masters").
 */
const ok = (code, label) => ({ code, label, verified: true });
const unknown = (code) => ({ code, label: null, verified: false });
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => unknown(String(from + i).padStart(2, "0")));

const GROUPS = Object.freeze({
  tax_status: {
    label: "Tax status", field: "tax_status", complete: false,
    note: "Only resident individuals are supported by the app today.",
    options: [ok("01", "Individual")],
  },
  gender: { label: "Gender", field: "gender", complete: true, options: [ok("M", "Male"), ok("F", "Female"), ok("O", "Other"), ok("T", "Transgender")] },
  occupation: {
    label: "Occupation", field: "occupation_code", complete: false,
    note: "NSE's list is larger. Only the codes below are confirmed.",
    options: [ok("02", "Services")],
  },
  holding_nature: { label: "Mode of holding", field: "holding_nature", complete: true, options: [ok("SI", "Single"), ok("JO", "Joint"), ok("AS", "Anyone or survivor")] },
  client_type: { label: "Account type", field: "client_type", complete: true, options: [ok("P", "Physical (no demat)"), ok("D", "Demat")] },
  kyc_type: {
    label: "KYC type", field: "primary_holder_kyc_type", complete: false,
    options: [ok("K", "KRA compliant"), ok("C", "CKYC compliant"), unknown("B"), unknown("E")],
  },
  dividend_payment_mode: {
    label: "Payout mode", field: "div_pay_mode", complete: false,
    options: [ok("04", "NEFT"), unknown("01"), unknown("02"), unknown("03"), unknown("05")],
  },
  communication_mode: { label: "Communication mode", field: "communication_mode", complete: false, options: [ok("E", "Electronic"), unknown("P"), unknown("M")] },
  paperless: { label: "Paperless", field: "paperless_flag", complete: true, options: [ok("Z", "Paperless"), ok("P", "Paper")] },
  contact_declaration: {
    label: "Whose mobile or email", field: "mobile_declaration_flag", complete: false,
    note: "Applies to mobile_declaration_flag and email_declaration_flag.",
    options: [ok("SE", "Self")],
  },
  nomination_opt: { label: "Add a nominee", field: "nomination_opt", complete: true, options: [ok("Y", "Yes"), ok("N", "No")] },
  nomination_authentication: {
    label: "How the nomination is confirmed", field: "nomination_authentication", complete: true,
    options: [ok("W", "Wet signature"), ok("O", "OTP authentication"), ok("E", "eSign")],
  },
  nominee_relationship: {
    label: "Nominee relationship", field: "nominees[].relationship", complete: false,
    note: "NSE accepts only the codes 01 to 23 (a word is rejected). What each code means is not confirmed yet.",
    options: range(1, 23),
  },
  bank_account_type: {
    label: "Bank account type", field: "banks[].account_type", complete: false,
    options: [ok("SB", "Savings"), unknown("CB"), unknown("NE"), unknown("NO")],
  },
  state: {
    label: "State", field: "state", complete: false,
    note: "NSE's list covers every state and union territory. Only the codes below are confirmed.",
    options: [ok("MA", "Maharashtra")],
  },
  country: { label: "Country", field: "country", complete: false, note: "The account form sends the country NAME (for example INDIA); FATCA sends a two-letter code.", options: [ok("IN", "India")] },
  fatca_address_type: { label: "FATCA address type", field: "address_type", complete: false, options: [ok("1", "Residential or business"), unknown("2"), unknown("3"), unknown("4"), unknown("5")] },
  fatca_id_type: { label: "FATCA tax ID type", field: "id1_type", complete: false, options: [ok("C", "PAN card")] },
  income_slab: { label: "Annual income", field: "income_slab", complete: false, options: [ok("32", "Above 1 lakh up to 5 lakh")] },
  source_of_wealth: { label: "Source of wealth", field: "source_of_wealth", complete: false, options: [ok("01", "Salary")] },
  pep: { label: "Politically exposed person", field: "pep_flag", complete: false, options: [ok("N", "No"), unknown("Y"), unknown("R")] },
  fatca_occupation_type: { label: "Occupation type", field: "occupation_type", complete: false, options: [ok("S", "Service"), unknown("B"), unknown("O"), unknown("X")] },
});

/** The full response for GET /masters. */
function mastersResponse() {
  const groups = Object.fromEntries(Object.entries(GROUPS).map(([key, group]) => [key, {
    ...group,
    options: group.options.map((option) => ({ ...option })),
  }]));
  const incomplete = Object.entries(GROUPS).filter(([, group]) => !group.complete).map(([key]) => key);
  return {
    groups,
    ready_for_launch: incomplete.length === 0,
    incomplete,
    note: "Options with verified:false are accepted by NSE but their meaning is not confirmed, so they have no label. Do not release the account form until NSE's code masters are added.",
  };
}

module.exports = { GROUPS, mastersResponse };
