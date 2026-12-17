import ast

ALLOWED_MODULES = ('heapq', 'typing', 'collections', 'math')

def validate_code(code: str):
    try:
        tree = ast.parse(code)
    except SyntaxError as e:
        raise ValueError(f"Syntax Error: {e.msg} at line {e.lineno}")
        
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name not in ALLOWED_MODULES:
                    raise ValueError(f"Importing '{alias.name}' is not allowed. Permitted modules: {', '.join(ALLOWED_MODULES)}.")
        elif isinstance(node, ast.ImportFrom):
            if node.module not in ALLOWED_MODULES:
                raise ValueError(f"Importing from '{node.module}' is not allowed. Permitted modules: {', '.join(ALLOWED_MODULES)}.")
        elif isinstance(node, ast.AsyncFunctionDef) or isinstance(node, ast.Await):
            raise ValueError("Async operations are not supported in Phase 1.")
