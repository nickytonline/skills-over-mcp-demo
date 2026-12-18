import { createDeployToolsApp } from "./deploy-tools.ts";
import { serve } from "./serve.ts";

serve("Northstar deploy tools", () => createDeployToolsApp());
