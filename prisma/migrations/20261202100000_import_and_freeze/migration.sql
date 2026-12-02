-- expand only: new nullable columns, nothing renamed or dropped
ALTER TABLE "sources" ADD COLUMN "origin" TEXT;
ALTER TABLE "editions" ADD COLUMN "origin" TEXT;
ALTER TABLE "editions" ADD COLUMN "import_meta" JSONB;
ALTER TABLE "editions" ADD COLUMN "frozen_at" TIMESTAMP(3);
ALTER TABLE "editions" ADD COLUMN "removed_at" TIMESTAMP(3);
ALTER TABLE "ep_editions" ADD COLUMN "frozen_at" TIMESTAMP(3);
