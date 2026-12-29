-- The status hint of deals (wish bb63281c, point 4). A stage can be closed (won, lost): such a deal needs no
-- next step and shows no status. Which stages are closed is data an admin sets; the two the CRM came with are
-- marked here, on the standard deal stage only and only while they still have the titles they came with.
ALTER TABLE "attribute_option" ADD COLUMN "closed" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
UPDATE "attribute_option" x
SET "closed" = true
FROM "attribute" a, "object" o
WHERE a."id" = x."attribute_id" AND o."id" = a."object_id" AND o."slug" = 'deals'
	AND a."slug" = 'stage' AND a."type" = 'status' AND a."standard" AND x."title" IN ('Won', 'Lost');
--> statement-breakpoint
-- Room after the stage for the two attributes seeding adds next (next_step, next_step_on: standard.ts), so
-- they stand where a new company has them.
UPDATE "attribute" a
SET "position" = a."position" + 2
FROM "attribute" s, "object" o
WHERE o."slug" = 'deals' AND s."object_id" = o."id" AND s."slug" = 'stage' AND s."standard"
	AND a."object_id" = o."id" AND a."position" > s."position"
	AND NOT EXISTS (SELECT 1 FROM "attribute" n WHERE n."object_id" = o."id" AND n."slug" IN ('next_step', 'next_step_on'));
--> statement-breakpoint
-- The deals table and board that came with the CRM (owner 'system', as in 0005) show the status, the table
-- the next step too: after the stage, else after the name. A view someone made stays as it is, a column it
-- has already is not added twice, and one whose slug a field of the company's own took is not added.
UPDATE "view" v
SET "columns" = (
	SELECT coalesce(jsonb_agg(c."col" ORDER BY c."place", c."nth"), '[]'::jsonb)
	FROM (
		SELECT e."col", e."place", 0 AS "nth" FROM jsonb_array_elements(v."columns") WITH ORDINALITY AS e ("col", "place")
		UNION ALL
		SELECT jsonb_build_object('attribute', n."slug", 'width', NULL),
			coalesce(
				(SELECT max(e."place") FROM jsonb_array_elements(v."columns") WITH ORDINALITY AS e ("col", "place") WHERE e."col" ->> 'attribute' = 'stage'),
				(SELECT max(e."place") FROM jsonb_array_elements(v."columns") WITH ORDINALITY AS e ("col", "place") WHERE e."col" ->> 'attribute' = 'name'),
				0),
			n."nth"
		FROM (VALUES ('attention', NULL, 1), ('next_step', 'text', 2), ('next_step_on', 'date', 3)) AS n ("slug", "type", "nth")
		WHERE (v."kind" = 'table' OR n."slug" = 'attention')
			AND NOT v."columns" @> jsonb_build_array(jsonb_build_object('attribute', n."slug"))
			AND NOT EXISTS (
				SELECT 1 FROM "attribute" a LEFT JOIN "list" l ON l."id" = a."list_id"
				WHERE a."slug" = n."slug" AND (l."object_id" = o."id" OR (a."object_id" = o."id" AND a."type" IS DISTINCT FROM n."type"))
			)
	) c
)
FROM "object" o
WHERE o."id" = v."object_id" AND o."slug" = 'deals' AND v."owner_id" = 'system';
