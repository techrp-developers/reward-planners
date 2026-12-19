/**
 * FATCA / CRS declaration for individual investors.
 *
 * Identity fields (PAN, name, date of birth, tax status) are copied from the
 * registered UCC so they cannot differ from it. UBO fields apply only to
 * non-individuals, which this app does not onboard.
 */
const { validate, str, oneOf, amount, date } = require("../utils/schema");
const { slash } = require("../utils/dates");

const FATCA_SHAPE = {
  place_of_birth: str({ required: true, max: 60 }),
  country_of_birth: str({ required: true, max: 3, upper: true }),
  address_type: oneOf(["1", "2", "3", "4", "5"], { required: true }),
  tax_res1: str({ required: true, max: 3, upper: true }),
  tpin1: str({ required: true, max: 20 }),
  id1_type: str({ required: true, max: 2, upper: true }),
  tax_res2: str({ max: 3, upper: true }), tpin2: str({ max: 20 }), id2_type: str({ max: 2, upper: true }),
  tax_res3: str({ max: 3, upper: true }), tpin3: str({ max: 20 }), id3_type: str({ max: 2, upper: true }),
  tax_res4: str({ max: 3, upper: true }), tpin4: str({ max: 20 }), id4_type: str({ max: 2, upper: true }),
  source_of_wealth: oneOf(["01", "02", "03", "04", "05", "06", "07", "08"], { required: true }), // NSE Member Desk list
  income_slab: oneOf(["31", "32", "33", "34", "35", "36"], { required: true }), // NSE Member Desk list
  net_worth: amount(),
  net_worth_date: date(),
  pep_flag: oneOf(["Y", "N", "R"], { required: true }),
  occupation_code: str({ required: true, max: 2 }),
  occupation_type: oneOf(["S", "B", "O", "X"], { required: true }),
  father_name: str({ max: 70 }),
  spouse_name: str({ max: 70 }),
};

const EMPTY_FIELDS = [
  "pekrn", "corp_servs", "exemp_code", "ffi_drnfe", "giin_no", "spr_entity", "giin_na", "giin_exemc",
  "nffe_catg", "act_nfe_sc", "nature_bus", "rel_listed", "ubo_count", "ubo_name", "ubo_pan",
  "ubo_nation", "ubo_add1", "ubo_add2", "ubo_add3", "ubo_city", "ubo_pin", "ubo_state", "ubo_cntry",
  "ubo_add_ty", "ubo_ctr", "ubo_tin", "ubo_id_ty", "ubo_cob", "ubo_dob", "ubo_gender", "ubo_fr_nam",
  "ubo_occ", "ubo_occ_ty", "ubo_tel", "ubo_mobile", "ubo_code", "ubo_hol_pc", "aadhaar_rp",
  "new_change", "filler1", "filler2",
];

const parseFatca = (body) => validate(FATCA_SHAPE, body);

function buildFatcaRecord(input, ucc) {
  const name = [ucc.primary_holder_first_name, ucc.primary_holder_middle_name, ucc.primary_holder_last_name]
    .filter(Boolean).join(" ");
  const residency = {};
  for (const i of [1, 2, 3, 4]) {
    residency[`tax_res${i}`] = input[`tax_res${i}`] || "";
    residency[`tpin${i}`] = input[`tpin${i}`] || "";
    residency[`id${i}_type`] = input[`id${i}_type`] || "";
  }

  return {
    ...Object.fromEntries(EMPTY_FIELDS.map((field) => [field, ""])),
    ...residency,
    pan_rp: ucc.primary_holder_pan || "",
    inv_name: name,
    dob: slash(ucc.primary_holder_dob),
    fr_name: input.father_name || "",
    sp_name: input.spouse_name || "",
    tax_status: ucc.tax_status,
    data_src: "E",
    log_name: name,
    addr_type: input.address_type,
    po_bir_inc: input.place_of_birth,
    co_bir_inc: input.country_of_birth,
    srce_wealt: input.source_of_wealth,
    inc_slab: input.income_slab,
    net_worth: input.net_worth || "",
    nw_date: slash(input.net_worth_date),
    pep_flag: input.pep_flag,
    occ_code: input.occupation_code,
    occ_type: input.occupation_type,
    exch_name: "O",
    ubo_appl: "N",
    ubo_df: "N",
    sdf_flag: "N",
  };
}

module.exports = { parseFatca, buildFatcaRecord };
