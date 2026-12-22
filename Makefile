# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Kairos Rails Contributors

.PHONY: verify test clean

verify:
	bash scripts/verify_all.sh

test:
	node --test test/*.test.mjs
	cd go && go vet ./... && go test -race -count=1 ./...
	PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s python -p 'test_*.py' -v

clean:
	rm -rf python/__pycache__ ./*.tgz c11/*.dSYM cpp20/*.dSYM rust/*.dSYM java21/out
