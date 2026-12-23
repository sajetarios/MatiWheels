// Shared by the driver form and the Worker. Optional exceptions require a reviewer.
globalThis.driverRequirements = function (v, a) {
  const ped = v === 2;
  const docs = {
    portrait: "Recent face photo",
    front: "Vehicle front",
    rear: ped ? "Rear or side showing body number" : "Rear showing plate",
  };
  const dates = {};
  if (!ped || a.motorized) {
    docs.license = "Driver’s license";
    docs.receipt = "Official receipt (OR)";
    docs.registration = "Certificate of registration (CR)";
    docs.insurance = "Insurance certificate";
    dates.licenseUntil = "License expiry";
    dates.registrationUntil = "Registration expiry";
    dates.insuranceUntil = "Insurance expiry";
  } else {
    docs.identity = "Photo ID";
  }
  if (ped || a.permit) {
    docs.permit = "Operating permit";
    dates.permitUntil = "Permit expiry";
  }
  if (a.ownership !== "Owned") docs.authority = "Owner’s authorization";
  return {docs, dates};
};
