const paths = {
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  message: "M21 11a9 9 0 0 1-12 8.5L3 21l1.5-6A9 9 0 1 1 21 11Z",
  code: "M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16",
  image: "M3 3h18v18H3zM3 17l5-5 4 4 4-6 5 6M10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  calendar: "M3 5h18v16H3zM7 3v4M17 3v4M3 10h18",
  panel: "M3 4h18v16H3zM10 4v16",
  download: "M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5",
  folder: "M2 5h8l2 3h10v12H2zM2 10h20"
};

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "ui-icon");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}

for (const node of document.querySelectorAll("[data-icon]")) node.prepend(icon(node.dataset.icon));
