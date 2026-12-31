import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Artwork, ExplicitBadge } from "./Artwork";

const image = (url: string) => [{ url, width: null, height: null }];

describe("<Artwork />", () => {
	it("shows a placeholder when the picture fails, and the next picture once it changes", () => {
		const { rerender } = render(<Artwork images={image("https://img.test/broken.jpg")} size={44} alt="Cover" />);
		fireEvent.error(screen.getByRole("img", { name: "Cover" }));
		expect(screen.queryByRole("img", { name: "Cover" })?.tagName).toBe("DIV");

		rerender(<Artwork images={image("https://img.test/next.jpg")} size={44} alt="Cover" />);
		const img = screen.getByRole("img", { name: "Cover" });
		expect(img.tagName).toBe("IMG");
		expect(img).toHaveAttribute("src", "https://img.test/next.jpg");
	});

	it("loads a picture that failed once back online", () => {
		render(<Artwork images={image("https://img.test/lost.jpg")} size={44} alt="Cover" />);
		fireEvent.error(screen.getByRole("img", { name: "Cover" }));
		expect(screen.getByRole("img", { name: "Cover" }).tagName).toBe("DIV");
		fireEvent.online(window);
		expect(screen.getByRole("img", { name: "Cover" }).tagName).toBe("IMG");
	});

	it("fades a cover in the first time only: one seen before is there at once on the next page", () => {
		const cover = <Artwork images={image("https://img.test/seen.jpg")} size={44} alt="Cover" />;
		const first = render(cover);
		expect(screen.getByRole("img")).toHaveClass("opacity-0");
		fireEvent.load(screen.getByRole("img"));
		expect(screen.getByRole("img")).toHaveClass("opacity-100");
		first.unmount();

		render(cover);
		expect(screen.getByRole("img")).toHaveClass("opacity-100");
	});

	it("uses a placeholder when there is no picture", () => {
		render(<Artwork images={[]} size={44} alt="Cover" />);
		expect(screen.getByRole("img", { name: "Cover" }).tagName).toBe("DIV");
	});
});

it("the E badge is read out as one word", () => {
	render(<ExplicitBadge />);
	expect(screen.getByText("Explicit")).toBeInTheDocument();
	expect(screen.getByText("E")).toHaveAttribute("aria-hidden", "true");
});
