import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Badge, ProductCard, Table, Empty, Button, ErrorState } from "@/components/ui";

afterEach(cleanup);

describe("UI kit", () => {
  it("Badge maps status to tone and humanises text", () => {
    render(<Badge>pending_payment</Badge>);
    const b = screen.getByText("pending payment");
    expect(b.className).toMatch(/amber/);
  });
  it("ProductCard shows price, sale tag and accessible image label", () => {
    render(<ProductCard p={{ id: "1", title: "Aurora Wireless Headphones", slug: "aurora", category: "Electronics", brand: "Nova", hue: 250, rating: 4.5, ratingCount: 10, priceCents: 7999, compareAtCents: 9999, sellerName: "Nova" }} />);
    expect(screen.getByText("$79.99")).toBeTruthy();
    expect(screen.getByText("Sale")).toBeTruthy();
    expect(screen.getByRole("img", { name: /Aurora Wireless Headphones illustration/ })).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toBe("/products/aurora");
  });
  it("Table renders loading skeleton, empty state and rows", () => {
    const cols = [{ h: "Name", c: (r: { n: string }) => r.n }];
    const { rerender, container } = render(<Table rows={undefined} cols={cols} />);
    expect(container.querySelectorAll(".skeleton").length).toBe(4);
    rerender(<Table rows={[]} cols={cols} empty="Nothing yet" />);
    expect(screen.getByText("Nothing yet")).toBeTruthy();
    rerender(<Table rows={[{ n: "Row A" }]} cols={cols} />);
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
    expect(screen.getByText("Row A")).toBeTruthy();
  });
  it("Button is disabled while loading; ErrorState offers retry", () => {
    let n = 0;
    render(<><Button loading>Pay</Button><ErrorState error={new Error("API down")} retry={() => n++} /></>);
    expect((screen.getByText("Pay").closest("button") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toMatch(/API down/);
    fireEvent.click(screen.getByText("Try again"));
    expect(n).toBe(1);
  });
  it("Empty state renders hint", () => {
    render(<Empty title="No products match" hint="Try a different search" />);
    expect(screen.getByText("Try a different search")).toBeTruthy();
  });
});
