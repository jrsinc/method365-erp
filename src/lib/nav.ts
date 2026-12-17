import type { ErpPermission } from "./permissions";

/** The ERP's own menu (no CRM menus). Items the user can't use are hidden. Icons are SVG path data (24×24). */
export type NavItem = { href: string; label: string; perm: ErpPermission; icon: string };

export const NAV: NavItem[] = [
  { href: "/", label: "Home", perm: "erp.view", icon: "M3 11.5 12 4l9 7.5M5 10v10h5v-6h4v6h5V10" },
  { href: "/receive", label: "Receive", perm: "erp.receive", icon: "M12 3v12m0 0-4-4m4 4 4-4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" },
  { href: "/returns", label: "Returns", perm: "erp.receive", icon: "M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" },
  { href: "/supplier-returns", label: "Supplier returns", perm: "erp.store", icon: "M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3" },
  { href: "/credit-notes", label: "Credit notes", perm: "erp.ship", icon: "M6 3h9l4 4v14H6zM9 12h6M9 16h6M14 3v5h5" },
  { href: "/dispositions", label: "Disposition", perm: "erp.store", icon: "M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3" },
  { href: "/stock", label: "Stock", perm: "erp.view", icon: "M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9ZM3 7.5l9 4.5 9-4.5M12 12v9" },
  { href: "/items", label: "Items", perm: "erp.view", icon: "M4 6h16M4 12h16M4 18h10" },
  { href: "/ship", label: "Ship", perm: "erp.ship", icon: "M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-.01M17 19a2 2 0 1 0 0-.01" },
  { href: "/temperature", label: "Temperature", perm: "erp.view", icon: "M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0ZM12 9v7" },
  { href: "/quality", label: "Quality", perm: "erp.qa", icon: "M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3Zm-3 9 2 2 4-4" },
  { href: "/reports", label: "Reports", perm: "erp.view", icon: "M4 20V10m6 10V4m6 16v-7m4 7H3" },
  { href: "/access", label: "Access", perm: "erp.access", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0" },
  { href: "/settings", label: "Settings", perm: "erp.settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z" },
];
