import type { RuleTester } from "oxlint/plugins-dev";

/** oxlint doesn't export the type of a rule. */
export type OxlintRule = Parameters<RuleTester["run"]>[1];

type AstNode = {
  type: string;
  range: [number, number];
  parent?: AstNode | null;
};

/** The classes to close at the end of the function creating them. */
const classesToClose = new Set(["CrossQuery", "DuckdbConnectionManager"]);

const findParent = (
  node: AstNode,
  isMatch: (parent: AstNode) => boolean
): AstNode | undefined => {
  let { parent } = node;
  while (parent && !isMatch(parent)) {
    ({ parent } = parent);
  }
  return parent ?? undefined;
};

const isFunction = (node: AstNode): boolean => node.type.includes("Function");

const isFinalizer = (node: AstNode): boolean =>
  node.parent?.type === "TryStatement" &&
  (node.parent as AstNode & { finalizer?: unknown }).finalizer === node;

/** ie: `cross.close`. */
const isMember = ({ parent }: AstNode, name: string): boolean =>
  parent?.type === "MemberExpression" &&
  (parent as AstNode & { property: { name?: string } }).property.name === name;

/** What it's given to, also in an object or an array: `{ manager }`. */
const findReceiver = (identifier: AstNode): AstNode | undefined =>
  findParent(
    identifier,
    ({ type }) =>
      !["Property", "ObjectExpression", "ArrayExpression"].includes(type)
  );

/** ie: `new DuckdbDatasource({ connection: manager })`. */
const isGivenToConstructor = (identifier: AstNode): boolean =>
  findReceiver(identifier)?.type === "NewExpression";

/** ie: `return manager`, `return { manager }` or `return new App(manager)`. */
const isReturned = (identifier: AstNode): boolean => {
  const receiver = findReceiver(identifier);
  return (
    receiver?.type === "ReturnStatement" ||
    (receiver?.type === "NewExpression" &&
      findReceiver(receiver)?.type === "ReturnStatement")
  );
};

/** The `try` calling `cross.close()` in its `finally`. */
const findClosingTry = (identifier: AstNode): AstNode | undefined => {
  const call = identifier.parent?.parent;
  return isMember(identifier, "close") &&
    call?.type === "CallExpression" &&
    (call as AstNode & { callee: unknown }).callee === identifier.parent
    ? (findParent(call, isFinalizer)?.parent ?? undefined)
    : undefined;
};

/**
 * Whether it's used before the `try`, which doesn't close it when this throws.
 * Building a statement or another instance is fine, and so is a function called
 * later.
 */
const isUsedBefore = (
  closingTry: AstNode,
  declaration: AstNode,
  identifiers: AstNode[]
): boolean =>
  identifiers.some(
    (identifier) =>
      identifier.range[0] > declaration.range[1] &&
      identifier.range[0] < closingTry.range[0] &&
      !isMember(identifier, "queryBuilder") &&
      !isGivenToConstructor(identifier) &&
      findParent(identifier, isFunction) === findParent(declaration, isFunction)
  );

/**
 * Report a `CrossQuery` or a `DuckdbConnectionManager` created in a function and
 * never safely closed: it needs `await using`, or `close()` in the `finally` of a
 * `try` running its calls.
 *
 * The ones living longer are accepted: created outside of a function, in a class
 * field, or returned to the caller. The same rule is documented for the users in
 * `docs/content/docs/sqlduck/cross-query.mdx`.
 */
export const requireClose: OxlintRule = {
  meta: {
    type: "problem",
    messages: {
      missing:
        "Use `await using {{name}} = new {{type}}()`, or call `{{name}}.close()` in a `finally`.",
    },
  },
  create: (context) => {
    return {
      VariableDeclarator: (node) => {
        const { init, parent } = node;
        if (
          init?.type !== "NewExpression" ||
          init.callee.type !== "Identifier" ||
          !classesToClose.has(init.callee.name) ||
          (parent.type === "VariableDeclaration" &&
            parent.kind === "await using") ||
          findParent(node, isFunction) === undefined
        ) {
          return;
        }
        const [variable] = context.sourceCode.getDeclaredVariables(node);
        const identifiers: AstNode[] =
          variable?.references.map(({ identifier }) => identifier) ?? [];
        const isHandled = identifiers.some((identifier) => {
          const closingTry = findClosingTry(identifier);
          return (
            isReturned(identifier) ||
            (closingTry !== undefined &&
              !isUsedBefore(closingTry, node, identifiers))
          );
        });
        if (variable !== undefined && !isHandled) {
          context.report({
            node,
            messageId: "missing",
            data: { name: variable.name, type: init.callee.name },
          });
        }
      },
    };
  },
};
