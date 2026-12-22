/** Whether this deployment is the engineering and construction edition (BRAND=sf-technical). */
export const isEngineering = () => process.env.BRAND === "sf-technical";
