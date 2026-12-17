-- Pin Accuracy Checks (Admin > Map Monitoring > Pin Accuracy Check).
--
-- MAO staff stand at a farm (or a barangay hall), record the phone's GPS
-- position, and the server stores how far that is from the spot saved on
-- the map. The collected checks are the field evidence of how accurate the
-- map is, and confirm farm pins that sit just beyond the mapped boundary.
--
-- map_lat / map_lng are copied from the record at the time of the check, so
-- a later change to the farm pin doesn't change past results.
--
-- Run this manually against your database — there is no migration runner in this repo.

CREATE TABLE map_accuracy_checks (
  id INT(11) NOT NULL AUTO_INCREMENT,
  target_type ENUM('farm', 'barangay') NOT NULL,
  farmer_id INT(11) NULL,
  barangay VARCHAR(60) NULL,
  map_lat DECIMAL(10,7) NOT NULL,
  map_lng DECIMAL(10,7) NOT NULL,
  gps_lat DECIMAL(10,7) NOT NULL,
  gps_lng DECIMAL(10,7) NOT NULL,
  gps_accuracy_m DECIMAL(7,1) NOT NULL,
  error_m DECIMAL(9,1) NOT NULL,
  note VARCHAR(255) NULL,
  checked_by INT(11) NOT NULL,
  checked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_map_accuracy_farmer (farmer_id),
  KEY idx_map_accuracy_checked_at (checked_at),
  CONSTRAINT map_accuracy_farmer_fk FOREIGN KEY (farmer_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT map_accuracy_checked_by_fk FOREIGN KEY (checked_by) REFERENCES users (id)
);
