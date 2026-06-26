"use client";

import { useState, useEffect } from "react";
import { api } from "@/lib/api";

export default function Home() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    api
      .get("/users")
      .then((res) => setUsers(res.data))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-8">
      <h1 className="text-3xl font-bold mb-6">Amity</h1>

      {loading && <p className="text-gray-500">Loading users…</p>}
      {error && <p className="text-red-500">Error: {error}</p>}

      {!loading && !error && (
        <div className="w-full max-w-md">
          <h2 className="text-xl font-semibold mb-3">Users ({users.length})</h2>
          {users.length === 0 ? (
            <p className="text-gray-400">No users yet.</p>
          ) : (
            <ul className="space-y-2">
              {users.map((u) => (
                <li
                  key={u._id}
                  className="border rounded-lg p-3 flex justify-between"
                >
                  <span>{u.name}</span>
                  <span className="text-gray-500">{u.email}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
