import React from "react";
import ReactDOM from "react-dom/client";
import { WebAppRoot } from "./app/WebAppRoot";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <WebAppRoot />
  </React.StrictMode>
);
