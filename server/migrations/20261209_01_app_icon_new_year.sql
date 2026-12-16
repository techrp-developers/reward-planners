-- Allow the New Year launcher icon key in CMS app-icon campaigns.
ALTER TABLE `app_icon_campaigns`
  MODIFY COLUMN `icon_key` enum('default','diwali','eid','christmas','holi','independence_day','navratri','dasera','new_year') NOT NULL;
