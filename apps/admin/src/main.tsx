import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Api } from "./api";
import "@epaper/theme/theme.css";
import "./style.css";
import "@epaper/theme/forme.css";
import "@epaper/theme/forme-chrome.css";
import { applyLook } from "./ui-switch";

applyLook("Forme · Admin");

createRoot(document.getElementById("root")!).render(<App api={new Api("")} />);
