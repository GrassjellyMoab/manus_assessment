import "@fontsource-variable/geist"
import "./index.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import App from "./App"
import { startTheme } from "@/lib/themes"

startTheme()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
