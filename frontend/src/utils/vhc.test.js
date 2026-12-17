import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { validateVhc, validateVhcFile, farmerDocumentLabel, farmerRequirementMessage, VHC_LABEL } from "./vhc";
import { documentLabel } from "./livestockDocRequirements";
import VhcStatus, { VhcBadge } from "../components/VhcStatus";
import VhcUploadModal from "../components/VhcUploadModal";

const VHC = {
  vhcNumber: "VHC-1",
  vhcVetName: "Dr. Reyes",
  vhcPrcLicense: "0012345",
  vhcHeadCount: "5",
  vhcIssuedOn: "2026-01-05",
  vhcExpiresOn: "2099-01-05",
};
const LABELS = {
  vhcNumber: /Certificate number/,
  vhcVetName: /veterinarian name/,
  vhcPrcLicense: /PRC license/,
  vhcIssuedOn: /Date issued/,
  vhcHeadCount: /Number of animals/,
  vhcExpiresOn: /Expiry date/,
};
const file = (type, size = 10) => {
  const f = new File(["x"], "cert", { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

test("all details are required and the expiry must be after the date issued", () => {
  expect(validateVhc(VHC)).toEqual({});
  expect(Object.keys(validateVhc({}))).toEqual(Object.keys(VHC));
  expect(validateVhc({ ...VHC, vhcExpiresOn: VHC.vhcIssuedOn }).vhcExpiresOn).toMatch(/after the date issued/);
  expect(validateVhc({ ...VHC, vhcPrcLicense: "ABC" }).vhcPrcLicense).toMatch(/numbers/);
  const expired = { ...VHC, vhcIssuedOn: "2020-01-01", vhcExpiresOn: "2020-02-01" };
  expect(validateVhc(expired).vhcExpiresOn).toMatch(/already expired/);
  expect(validateVhc(expired, false)).toEqual({});
});

test("only JPG, PNG and PDF up to 5 MB", () => {
  expect(validateVhcFile(file("application/pdf", 5 * 1024 * 1024))).toBeNull();
  expect(validateVhcFile(file("image/webp"))).toMatch(/JPG, PNG, or PDF/);
  expect(validateVhcFile(file("image/png", 6 * 1024 * 1024))).toMatch(/5 MB/);
});

test("only farmer pages use the new name", () => {
  expect(farmerDocumentLabel("vet_health")).toBe(VHC_LABEL);
  expect(farmerRequirementMessage("Goat", "livestock")).toContain(VHC_LABEL);
  expect(documentLabel("vet_health")).toBe("Veterinary health certificate");
});

test("a rejected VHC shows the reason and an upload button", () => {
  const onUpload = jest.fn();
  render(
    <VhcStatus listing={{ status: "Rejected", vhc_status: "Rejected", review_note: "Blurry scan" }} onUpload={onUpload} />
  );
  expect(screen.getByText("VHC: Rejected")).toBeInTheDocument();
  expect(screen.getByText(/Blurry scan/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("Upload new VHC"));
  expect(onUpload).toHaveBeenCalled();
});

test("an expired VHC shows a warning; a farm product shows nothing", () => {
  render(<VhcStatus listing={{ status: "Available", vhc_status: "Expired", vhc_expires_on: "2020-02-01" }} />);
  expect(screen.getByText(/expired on Feb 1, 2020/)).toBeInTheDocument();
  const { container } = render(<VhcBadge status={null} />);
  expect(container).toBeEmptyDOMElement();
});

test("the upload window reports every missing field, then sends the form with progress", async () => {
  let request;
  global.XMLHttpRequest = jest.fn(function () {
    request = this;
    this.upload = {};
    this.open = jest.fn();
    this.setRequestHeader = jest.fn();
    this.send = jest.fn();
  });
  const onSaved = jest.fn();
  render(
    <VhcUploadModal listing={{ id: 5, livestock_type: "Goat", status: "Rejected" }} onClose={() => {}} onSaved={onSaved} />
  );

  fireEvent.click(screen.getByText("Submit for review"));
  expect(screen.getAllByText(/^(Enter the|Choose a photo)/)).toHaveLength(6);
  expect(request).toBeUndefined();

  Object.entries(VHC).forEach(([name, value]) =>
    fireEvent.change(screen.getByLabelText(LABELS[name]), { target: { value } })
  );
  fireEvent.change(screen.getByLabelText(/Choose file/), { target: { files: [file("application/pdf")] } });
  fireEvent.click(screen.getByText("Submit for review"));

  expect(request.open.mock.calls[0]).toEqual(["PUT", expect.stringContaining("/api/listings/5/vhc")]);
  expect(request.send.mock.calls[0][0].get("vhcNumber")).toBe("VHC-1");

  act(() => request.upload.onprogress({ lengthComputable: true, loaded: 4, total: 10 }));
  expect(await screen.findByText("Uploading... 40%")).toBeInTheDocument();

  request.status = 200;
  request.responseText = JSON.stringify({ message: "done" });
  request.onload();
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith("done"));
});
