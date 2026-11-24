// Safety: tests must never touch the dev or live database.
if (!process.env.DATABASE_URL?.endsWith("/lwf_alex_test")) throw new Error("tests must use lwf_alex_test");
