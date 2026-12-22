UPDATE "Subtask" AS s
SET "sortOrder" = r.rn
FROM (
  SELECT "id",
         ROW_NUMBER() OVER (
           PARTITION BY "taskId"
           ORDER BY "isComplete" ASC, "sortOrder" ASC, "createdAt" ASC, "id" ASC
         ) - 1 AS rn
  FROM "Subtask"
) AS r
WHERE s."id" = r."id" AND s."sortOrder" <> r.rn;
