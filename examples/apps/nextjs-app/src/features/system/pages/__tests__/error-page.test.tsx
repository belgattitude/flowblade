import { render, screen } from "@testing-library/react";
import { expect, describe, it } from "vitest";

import { ErrorPage } from "@/features/system/pages";

describe("errorPage test", () => {
  it("should contain error passed status code", () => {
    render(<ErrorPage statusCode={500} />);

    expect(screen.getByTestId("error-status-code")).toHaveTextContent("500");
  });
});
