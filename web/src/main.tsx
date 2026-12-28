import "./topRow";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Home } from "./Home";
import { TOKEN } from "./model";
import "./shared-window/adnotae-ui.css";
import "./shared-window/adnotae-ui.js";
import "./styles.css";

createRoot(document.getElementById("root")!).render(TOKEN ? <App /> : <Home />);
