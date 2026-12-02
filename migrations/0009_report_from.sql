-- The address a farm's weekly report is sent from, on the farm's own sub-domain
-- (rapport@sepopo.efermes.com). The sub-domain must be onboarded in Cloudflare
-- Email Service (Email Sending) for the account that runs the Worker.
ALTER TABLE farms ADD COLUMN report_from TEXT;
