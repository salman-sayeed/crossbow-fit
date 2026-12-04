-- Admin part 2, step 3: "last changed by X at time" per settings tab reads the newest
-- activity log of each action (settings.general, settings.contact, …).
-- Also serves the activity log's action filter later.
CREATE INDEX activity_logs_action ON activity_logs (action, at);
