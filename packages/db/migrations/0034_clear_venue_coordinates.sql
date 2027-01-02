-- Deletes every stored venue coordinate; venue names, addresses and place ids stay.
UPDATE "gigs" SET "lat" = NULL, "lng" = NULL WHERE "lat" IS NOT NULL OR "lng" IS NOT NULL;
