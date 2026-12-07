package pmamm

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
)

const (
	// PythReceiverProgramID is the canonical Solana Pyth Receiver program ID.
	PythReceiverProgramID = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ"
	// PythSolUsdAccount is the sponsored Solana Devnet SOL/USD PriceUpdateV2 account.
	PythSolUsdAccount = "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"
	// PythBtcUsdAccount is the sponsored Solana Devnet BTC/USD PriceUpdateV2 account.
	PythBtcUsdAccount = "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo"

	pythMinLenFull         = 133
	pythVerificationFull   = 1
	pythMaxConfRatioBps    = 200
	pythTargetExpo         = -6
	pythMinExpo            = -18
)

var (
	pythPriceUpdateV2Disc = [8]byte{34, 241, 35, 99, 157, 126, 244, 205}

	ErrInvalidPythData       = errors.New("pmamm: invalid Pyth PriceUpdateV2 data")
	ErrPythNotFullyVerified  = errors.New("pmamm: Pyth update not VerificationLevel::Full")
	ErrPythConfidenceTooWide = errors.New("pmamm: Pyth confidence exceeds 200 bps")
)

// PythPrice holds a verified, micro-USD-normalized Pyth PriceUpdateV2 observation.
type PythPrice struct {
	FeedIDHex   string `json:"feedIdHex"`
	PriceE6     uint64 `json:"priceE6"`
	ConfE6      uint64 `json:"confE6"`
	Expo        int32  `json:"expo"`
	PublishTime int64  `json:"publishTime"`
	PostedSlot  uint64 `json:"postedSlot"`
}

// DecodePythPriceV2 parses and validates a Pyth PriceUpdateV2 account matching programs/stance/src/pyth_reader.rs.
func DecodePythPriceV2(data []byte) (*PythPrice, error) {
	if len(data) < pythMinLenFull {
		return nil, fmt.Errorf("%w: got %d bytes, need >= %d", ErrInvalidPythData, len(data), pythMinLenFull)
	}
	if !bytes.Equal(data[0:8], pythPriceUpdateV2Disc[:]) {
		return nil, fmt.Errorf("%w: discriminator mismatch", ErrInvalidPythData)
	}
	if data[40] != pythVerificationFull {
		return nil, ErrPythNotFullyVerified
	}

	priceI64, err := readInt64LE(data[73:81])
	if err != nil || priceI64 <= 0 {
		return nil, fmt.Errorf("%w: non-positive price %d", ErrInvalidPythData, priceI64)
	}
	priceU64 := uint64(priceI64)
	confU64 := binary.LittleEndian.Uint64(data[81:89])
	expo, err := readInt32LE(data[89:93])
	if err != nil || expo < pythMinExpo || expo > 0 {
		return nil, fmt.Errorf("%w: unsupported expo %d", ErrInvalidPythData, expo)
	}

	// Exact cross-multiplied confidence check: conf * 10_000 <= price * 200.
	lhs := new(big.Int).Mul(new(big.Int).SetUint64(confU64), big.NewInt(10_000))
	rhs := new(big.Int).Mul(new(big.Int).SetUint64(priceU64), big.NewInt(pythMaxConfRatioBps))
	if lhs.Cmp(rhs) > 0 {
		return nil, ErrPythConfidenceTooWide
	}

	priceE6, err := normalizePythToE6(priceU64, expo)
	if err != nil || priceE6 == 0 {
		return nil, fmt.Errorf("%w: price normalization failed", ErrInvalidPythData)
	}
	confE6, err := normalizePythToE6(confU64, expo)
	if err != nil {
		return nil, fmt.Errorf("%w: conf normalization failed", ErrInvalidPythData)
	}

	pubTime, err := readInt64LE(data[93:101])
	if err != nil {
		return nil, fmt.Errorf("%w: publish_time decode failed", ErrInvalidPythData)
	}
	return &PythPrice{
		FeedIDHex:   hex.EncodeToString(data[41:73]),
		PriceE6:     priceE6,
		ConfE6:      confE6,
		Expo:        expo,
		PublishTime: pubTime,
		PostedSlot:  binary.LittleEndian.Uint64(data[125:133]),
	}, nil
}

func normalizePythToE6(raw uint64, expo int32) (uint64, error) {
	val := new(big.Int).SetUint64(raw)
	if expo < pythTargetExpo {
		shift := pythTargetExpo - expo
		div := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(shift)), nil)
		val.Quo(val, div)
	} else if expo > pythTargetExpo {
		shift := expo - pythTargetExpo
		mul := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(shift)), nil)
		val.Mul(val, mul)
	}
	if !val.IsUint64() {
		return 0, ErrInvalidPythData
	}
	return val.Uint64(), nil
}

// FetchPythPriceV2 reads and verifies a live Pyth PriceUpdateV2 account from Solana RPC.
func (c *Client) FetchPythPriceV2(ctx context.Context, accountPubkey string) (*PythPrice, error) {
	raw, owner, err := c.FetchAccountData(ctx, accountPubkey)
	if err != nil {
		return nil, err
	}
	if owner != PythReceiverProgramID {
		return nil, fmt.Errorf("pmamm: unexpected Pyth owner %s (want %s)", owner, PythReceiverProgramID)
	}
	return DecodePythPriceV2(raw)
}
