// Safety: tests must never touch the dev or live database.
if (!/\/lwf_alex_test\w*$/.test(process.env.DATABASE_URL ?? "")) throw new Error("tests must use a lwf_alex_test* database");
