import Link from "next/link";
import type { FC } from "react";

interface Props {
  title?: string;
}

export const NotFoundPage: FC<Props> = (props) => {
  const { title = "404 - Not Found" } = props;
  return (
    <>
      <title>{title}</title>
      <div className="size-screen flex flex-col items-center justify-center bg-white">
        <h1
          data-testid="not-found-title"
          className="text-5xl text-black md:text-4xl lg:text-5xl"
        >
          {title}
        </h1>
        <p className="mbs-5 text-center text-xl no-underline hover:underline">
          <Link href="/">{title}</Link>
        </p>
      </div>
    </>
  );
};
