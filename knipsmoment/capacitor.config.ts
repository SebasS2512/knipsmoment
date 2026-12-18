import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "de.knipsmoment.app",
  appName: "Knipsmoment",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
};

export default config;
