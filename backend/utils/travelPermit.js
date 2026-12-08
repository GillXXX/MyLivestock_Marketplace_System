// Livestock travel permit: animals going outside the Caraga region need
// one, uploaded by the buyer before the deal can be completed. Moving them
// within Caraga needs none. Farm products (eggs, meat, crops) are not
// covered. See migrations/0038_travel_permit.sql.

const { getCategory } = require("./productCatalog");
const { PRIVATE_FILENAME, signedFileUrl } = require("./privateFiles");

const REGION_NAME = "Caraga";
const TRAVEL_SCOPES = ["within_region", "outside_region"];
const DESTINATION_MAX_LENGTH = 150;

const isLivestockDeal = (deal) => getCategory(deal.livestock_type, deal.category) === "livestock";

// Why a deal can't be completed yet because of the travel permit, or null.
const travelPermitBlock = (deal) => {
  if (!isLivestockDeal(deal)) return null;
  if (!deal.travel_scope) {
    return `Choose where the animals are going (within or outside ${REGION_NAME}) before completing this deal`;
  }
  if (deal.travel_scope === "outside_region" && !deal.travel_permit_file) {
    return `Upload the livestock travel permit first — it's required for animals leaving the ${REGION_NAME} region`;
  }
  return null;
};

// Checks the buyer's answer. Returns { scope, destination } or { error }.
const validateDestination = (body) => {
  const scope = String(body.scope || "");
  if (!TRAVEL_SCOPES.includes(scope)) {
    return { error: `Please choose whether the animals stay within ${REGION_NAME} or go outside it` };
  }
  if (scope === "within_region") return { scope, destination: null };

  const destination = String(body.destination || "").trim();
  if (!destination || destination.length > DESTINATION_MAX_LENGTH) {
    return { error: `Please enter where the animals are going (province / city, up to ${DESTINATION_MAX_LENGTH} characters)` };
  }
  return { scope, destination };
};

// A row for someone allowed to see the permit: the stored file becomes a
// fresh signed link (travel_permit_url); the raw file name isn't sent.
const withTravelPermitLink = (row) => {
  const { travel_permit_file: file, ...rest } = row;
  let url = null;
  if (file) url = PRIVATE_FILENAME.test(file) ? signedFileUrl(file) : file;
  return { ...rest, travel_permit_url: url };
};

module.exports = {
  REGION_NAME,
  TRAVEL_SCOPES,
  isLivestockDeal,
  travelPermitBlock,
  validateDestination,
  withTravelPermitLink,
};
