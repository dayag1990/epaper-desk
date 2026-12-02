-- expand-only: a paper may override how its justifying templates justify Tamil body text (word | inter-character); NULL = the template decides
ALTER TABLE "papers" ADD COLUMN "justify_mode" TEXT;
