import { createRoot } from "react-dom/client";

import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./editor.css";
import { EditorApp } from "./EditorApp";

createRoot(document.getElementById("root")!).render(<EditorApp />);
