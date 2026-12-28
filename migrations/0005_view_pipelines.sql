-- The People and Companies tables that came with the CRM show the pipeline stage next to the name (wish
-- bb63281c). Only those (owner 'system'); a view someone made stays as it is, and the column can be hidden.
UPDATE "view" v
SET "columns" = CASE WHEN v."columns" -> 0 ->> 'attribute' = 'name'
	THEN jsonb_build_array(v."columns" -> 0, '{"attribute": "in_pipelines", "width": null}'::jsonb) || (v."columns" - 0)
	ELSE '[{"attribute": "in_pipelines", "width": null}]'::jsonb || v."columns" END
FROM "object" o
WHERE o."id" = v."object_id" AND o."slug" IN ('people', 'companies') AND v."owner_id" = 'system' AND v."kind" = 'table'
	AND NOT v."columns" @> '[{"attribute": "in_pipelines"}]'::jsonb;
