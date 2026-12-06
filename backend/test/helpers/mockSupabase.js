const createResponse = () => ({
    statusCode: null,
    body: null,
    status(code) {
        this.statusCode = code;
        return this;
    },
    json(body) {
        this.body = body;
        return this;
    }
});

// Minimal in-memory Supabase query mock for controller unit tests.
// Supports select/insert/update/delete with eq/in filters, single/maybeSingle,
// and awaitable queries. Configure per-table errors and update-only errors.
const createMockSupabase = ({
    tables = {},
    errors = {},
    updateErrors = {},
    insertErrors = {}
} = {}) => {
    const state = {
        tables: JSON.parse(JSON.stringify(tables)),
        writes: [],
        queries: []
    };

    const matches = (row, filters) =>
        Object.entries(filters).every(([key, condition]) => {
            if (condition && typeof condition === "object" && condition.kind === "in") {
                return condition.values.some((value) => String(value) === String(row[key]));
            }
            if (condition && typeof condition === "object" && condition.kind === "ilike") {
                const escaped = String(condition.pattern || "")
                    .replace(/\\([%_\\])/g, "$1")
                    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
                    .replace(/%/g, ".*")
                    .replace(/_/g, ".");
                return new RegExp(`^${escaped}$`, "i").test(String(row[key] ?? ""));
            }
            return String(row[key]) === String(condition);
        });

    const idKeyFor = (table) => {
        if (table === "admissions") return "admission_id";
        if (table === "discharges") return "discharge_id";
        if (table === "beds") return "bed_id";
        if (table === "appointments") return "appointment_id";
        if (table === "doctors") return "doctor_id";
        if (table === "patients") return "patient_id";
        if (table === "departments") return "department_id";
        return "id";
    };

    const supabase = {
        from(table) {
            const query = {
                table,
                filters: {},
                operation: "select",
                values: null,
                columns: null,
                select(columns) {
                    this.columns = columns;
                    return this;
                },
                eq(key, value) {
                    this.filters[key] = value;
                    return this;
                },
                in(key, values) {
                    this.filters[key] = { kind: "in", values };
                    return this;
                },
                ilike(key, pattern) {
                    this.filters[key] = { kind: "ilike", pattern };
                    return this;
                },
                limit() {
                    return this;
                },
                order() {
                    return this;
                },
                insert(values) {
                    this.operation = "insert";
                    this.values = Array.isArray(values) ? values[0] : values;
                    return this;
                },
                update(values) {
                    this.operation = "update";
                    this.values = values;
                    return this;
                },
                delete() {
                    this.operation = "delete";
                    return this;
                },
                async execute() {
                    const tableError =
                        errors[table] ||
                        (this.operation === "update" ? updateErrors[table] : null) ||
                        (this.operation === "insert" ? insertErrors[table] : null);

                    if (tableError) {
                        return { data: null, error: tableError };
                    }

                    const rows = state.tables[table] || [];
                    state.queries.push({
                        table,
                        operation: this.operation,
                        filters: { ...this.filters }
                    });

                    if (this.operation === "insert") {
                        const idKey = idKeyFor(table);
                        const nextId =
                            String(Math.max(0, ...rows.map((row) => Number(row[idKey]) || 0)) + 1);
                        const inserted = { [idKey]: nextId, ...this.values };
                        rows.push(inserted);
                        state.writes.push({ table, operation: "insert", values: this.values });
                        return { data: [inserted], error: null };
                    }

                    const matched = rows.filter((row) => matches(row, this.filters));

                    if (this.operation === "update") {
                        matched.forEach((row) => Object.assign(row, this.values));
                        state.writes.push({
                            table,
                            operation: "update",
                            filters: { ...this.filters },
                            values: this.values
                        });
                        return { data: matched, error: null };
                    }

                    if (this.operation === "delete") {
                        state.tables[table] = rows.filter((row) => !matches(row, this.filters));
                        state.writes.push({
                            table,
                            operation: "delete",
                            filters: { ...this.filters }
                        });
                        return { data: matched, error: null };
                    }

                    return { data: matched, error: null, count: matched.length };
                },
                maybeSingle: async function () {
                    const result = await this.execute();
                    return { data: result.data?.[0] ?? null, error: result.error };
                },
                single: async function () {
                    const result = await this.execute();
                    return { data: result.data?.[0] ?? null, error: result.error };
                },
                then(resolve, reject) {
                    return this.execute().then(resolve, reject);
                }
            };

            return query;
        }
    };

    return { state, supabase };
};

const createRequest = ({ role, body = {}, params = {}, query = {}, profile = { user_id: "20" }, supabase }) => ({
    params,
    query,
    body,
    auth: { role, profile },
    supabase
});

module.exports = {
    createResponse,
    createMockSupabase,
    createRequest
};