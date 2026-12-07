import { AppRegistry } from "react-native";
import { MobileAppRoot } from "./src/mobile/MobileAppRoot";
import { name as appName } from "./app.json";

AppRegistry.registerComponent(appName, () => MobileAppRoot);
