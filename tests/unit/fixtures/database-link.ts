/** A wire to the test database that a test can cut and mend, so "the database is down" is real. */
import net from "node:net";

export async function databaseLink(url: string) {
  const target = new URL(url);
  const open = new Set<net.Socket>();
  let up = true;
  const server = net.createServer((client) => {
    if (!up) return void client.destroy();
    const db = net.connect(Number(target.port || 5432), target.hostname);
    for (const [a, b] of [[client, db], [db, client]] as const) {
      open.add(a);
      a.on("error", () => {}).on("close", () => {
        open.delete(a);
        b.destroy();
      });
      a.pipe(b);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const through = new URL(url);
  through.hostname = "127.0.0.1";
  through.port = String((server.address() as net.AddressInfo).port);
  return {
    url: through.href,
    cut() {
      up = false;
      for (const s of open) s.destroy();
    },
    mend() {
      up = true;
    },
    close() {
      this.cut();
      server.close();
    },
  };
}
