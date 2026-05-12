export function defineTool({ name, description, properties = {}, required = [], execute }) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false
    },
    execute
  };
}