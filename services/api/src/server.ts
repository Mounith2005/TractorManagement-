import { app, closeDatabase, initialize } from "./index";

const port = Number(process.env.PORT ?? 4000);

void initialize()
  .then(() => {
    app.listen(port, process.env.HOST ?? "0.0.0.0", () => {
      console.log(`Tractor Accounting API listening on port ${port}`);
    });
  })
  .catch(async (error: unknown) => {
    console.error("API startup failed", error);
    await closeDatabase();
    process.exitCode = 1;
  });
