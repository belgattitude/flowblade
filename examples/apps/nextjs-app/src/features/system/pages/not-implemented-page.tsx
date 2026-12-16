import type { FC } from "react";

interface Props {
  title?: string;
}

export const NotImplementedPage: FC<Props> = (props) => {
  const { title = "Not implemented" } = props;
  return (
    <>
      <title>{title}</title>
      <div className="flex flex-1 flex-col items-center justify-center bg-white">
        <h1
          data-testid="not-found-title"
          className="text-5xl text-black md:text-4xl lg:text-5xl"
        >
          {title}
        </h1>
        <p className="mbs-5 text-center text-xl no-underline hover:underline">
          This feature is not implemented yet.
        </p>
      </div>
    </>
  );
};
