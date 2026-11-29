import { runDemo } from "./client_demo.js";
import { createTishServer, HOST, PORT } from "./mock_server.js";

const server = createTishServer();

server.listen(PORT, HOST, async () => {
  try {
    await runDemo();
  } finally {
    server.close();
  }
});