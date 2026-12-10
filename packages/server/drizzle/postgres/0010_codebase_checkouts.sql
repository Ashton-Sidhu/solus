CREATE TABLE "codebase_checkouts" (
	"codebase_id" text NOT NULL,
	"host_id" text NOT NULL,
	"path" text NOT NULL,
	"name" text NOT NULL,
	"repository_key" text NOT NULL,
	CONSTRAINT "codebase_checkouts_codebase_id_host_id_path_pk" PRIMARY KEY("codebase_id","host_id","path")
);
